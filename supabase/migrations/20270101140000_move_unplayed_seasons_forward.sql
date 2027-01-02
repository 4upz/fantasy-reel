-- A season whose draft never finished used to stay in its old year for good:
-- complete-seasons only ends active seasons. Worse, finishing that draft in
-- January activated a season whose season_end had already passed, so the next
-- morning's run completed it with nobody having played.
--
-- Such a season moves to the current year instead. It keeps its id, people,
-- teams, settings, invite links and Discord channel. Nothing was played, so
-- there is no result to archive and no reason for a second `leagues` row.

-- Relabels a season that is past its end date. Every caller holds the league
-- row lock and has checked that the season has not been played.
-- season_end passes mid-year only when the commissioner chose an earlier date;
-- the year stays the same then, and the season runs to 31 December.
CREATE FUNCTION private.move_season_past_end(p_league_id UUID)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  UPDATE public.leagues l SET
    season_year = y.season_year,
    season_end = make_date(y.season_year, 12, 31),
    trade_deadline = CASE WHEN l.trade_deadline >= y.today THEN l.trade_deadline END
  FROM (
    SELECT id, (now() AT TIME ZONE 'UTC')::DATE AS today,
      greatest(season_year, extract(YEAR FROM now() AT TIME ZONE 'UTC')::INTEGER) AS season_year
    FROM public.leagues WHERE id = p_league_id
  ) y
  WHERE l.id = y.id AND l.season_end < y.today;
$$;
REVOKE ALL ON FUNCTION private.move_season_past_end(UUID) FROM PUBLIC, anon, authenticated, service_role;

-- The daily complete-seasons cron calls this for each season past its end date
-- that is still in setup or in its draft. Outcomes:
--   setup            moved, still in setup
--   draft_continued  moved with the draft and its picks as they were
--   draft_restarted  an abandoned draft: back to setup, picks cleared
-- A draft is abandoned when nothing has happened in it for 30 days and it has
-- no picks, or has picks from before the new season. A draft being played over
-- New Year is never cleared.
CREATE FUNCTION public.advance_unplayed_season(p_league_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_old public.leagues;
  v_new public.leagues;
  v_last_activity TIMESTAMPTZ;
  v_picks INTEGER;
  v_old_picks INTEGER;
  v_outcome TEXT;
BEGIN
  SELECT * INTO v_old FROM public.leagues WHERE id = p_league_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', FALSE, 'reason', 'not_found'); END IF;
  -- Rechecked under the lock: the draft may have finished, or the commissioner
  -- moved the date, since the cron read its list.
  IF v_old.status IS NULL OR v_old.status NOT IN ('setup', 'drafting', 'counterpicking') THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'already_played');
  END IF;
  IF v_old.season_end >= (now() AT TIME ZONE 'UTC')::DATE THEN
    RETURN jsonb_build_object('ok', FALSE, 'reason', 'not_due');
  END IF;

  -- Read before the update below touches updated_at.
  v_last_activity := greatest(v_old.updated_at,
    (SELECT max(picked_at) FROM public.draft_picks WHERE league_id = p_league_id),
    (SELECT max(created_at) FROM public.counterpicks WHERE league_id = p_league_id));

  PERFORM private.move_season_past_end(p_league_id);
  SELECT * INTO v_new FROM public.leagues WHERE id = p_league_id;

  IF v_old.status = 'setup' THEN
    v_outcome := 'setup';
  ELSE
    SELECT count(*), count(*) FILTER (WHERE m.release_date < make_date(v_new.season_year, 1, 1))
      INTO v_picks, v_old_picks
    FROM public.draft_picks d JOIN public.movies m ON m.id = d.movie_id
    WHERE d.league_id = p_league_id;
    v_outcome := CASE
      WHEN v_last_activity < now() - INTERVAL '30 days' AND (v_picks = 0 OR v_old_picks > 0)
        THEN 'draft_restarted'
      ELSE 'draft_continued'
    END;
  END IF;

  IF v_outcome = 'draft_restarted' THEN
    -- Counterpicks go with their picks. The outbox and receipts have to go too:
    -- their keys would silence the new draft's "draft is open" post.
    DELETE FROM public.draft_picks WHERE league_id = p_league_id;
    DELETE FROM public.draft_submissions WHERE league_id = p_league_id;
    DELETE FROM public.draft_notification_outbox WHERE league_id = p_league_id;
    DELETE FROM public.team_scores s USING public.teams t, public.league_participants p
      WHERE s.team_id = t.id AND t.participant_id = p.id AND p.league_id = p_league_id;
    UPDATE public.team_auto_draft SET stuck_turn = NULL WHERE league_id = p_league_id;
    -- FALSE: the new draft gets a new order unless the commissioner sets one.
    UPDATE public.leagues SET status = 'setup', custom_draft_order = FALSE WHERE id = p_league_id;
  END IF;

  IF v_outcome <> 'draft_continued' THEN
    UPDATE public.leagues SET
      draft_start_date = CASE WHEN draft_start_date >= now() THEN draft_start_date END,
      draft_end_date = CASE WHEN draft_end_date >= now() THEN draft_end_date END
    WHERE id = p_league_id;
  END IF;

  RETURN jsonb_build_object('ok', TRUE, 'outcome', v_outcome,
    'previous_season_year', v_old.season_year, 'season_year', v_new.season_year);
END;
$$;
COMMENT ON FUNCTION public.advance_unplayed_season(UUID) IS
'Moves a season that passed its season_end before its draft finished into the current year, in place. Abandoned drafts go back to setup with their picks cleared; others continue. Called by the complete-seasons cron.';
REVOKE ALL ON FUNCTION public.advance_unplayed_season(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.advance_unplayed_season(UUID) TO service_role;

-- The cron runs once a day. These two close the hours in between, when a draft
-- could start or finish in a season that is already over.

-- As before (20260911215230), plus the move.
CREATE OR REPLACE FUNCTION public.start_draft(p_league_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_league public.leagues;
  v_count INTEGER;
  v_valid_order BOOLEAN;
BEGIN
  v_league := public.lock_draft_setup(p_league_id);
  PERFORM private.move_season_past_end(p_league_id);
  SELECT count(*) INTO v_count FROM public.league_participants
  WHERE league_id = p_league_id AND status = 'active';
  IF v_count < 2 THEN
    RAISE EXCEPTION 'Need at least 2 participants to start the draft' USING ERRCODE = 'PT400';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.league_participants p
    WHERE p.league_id = p_league_id AND p.status = 'active'
      AND NOT EXISTS (SELECT 1 FROM public.teams t WHERE t.participant_id = p.id)
  ) THEN
    RAISE EXCEPTION 'Every participant needs a team before the draft starts' USING ERRCODE = 'PT400';
  END IF;
  PERFORM public.randomize_draft_order_if_needed(p_league_id);
  SELECT count(DISTINCT draft_order) = v_count AND min(draft_order) = 1 AND max(draft_order) = v_count
    INTO v_valid_order
  FROM public.league_participants WHERE league_id = p_league_id AND status = 'active';
  IF NOT coalesce(v_valid_order, FALSE) THEN
    RAISE EXCEPTION 'Draft order is incomplete. Set the order again before starting.' USING ERRCODE = 'PT400';
  END IF;
  UPDATE public.leagues SET status = 'drafting' WHERE id = p_league_id RETURNING * INTO v_league;
  PERFORM public.enqueue_draft_notification(p_league_id, 'start:' || p_league_id, 'draft_started',
    jsonb_build_object('participant_count', v_count, 'next_team_id',
      (SELECT t.id FROM public.teams t JOIN public.league_participants p ON p.id = t.participant_id
       WHERE p.league_id = p_league_id AND p.status = 'active' AND p.draft_order = 1)));
  RETURN jsonb_build_object('league', to_jsonb(v_league), 'participant_count', v_count);
END;
$$;

-- As before (20260911215230), plus the move.
CREATE OR REPLACE FUNCTION public.activate_drafted_league(p_league_id UUID)
RETURNS public.leagues LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_league public.leagues; v_team RECORD;
BEGIN
  SELECT * INTO v_league FROM public.leagues WHERE id = p_league_id FOR UPDATE;
  IF v_league.status NOT IN ('drafting', 'counterpicking') OR v_league.status IS NULL THEN
    RAISE EXCEPTION 'League status has changed, please refresh' USING ERRCODE = 'PT409';
  END IF;
  PERFORM public.require_draft_complete(p_league_id);
  PERFORM private.move_season_past_end(p_league_id);
  FOR v_team IN SELECT t.id FROM public.teams t JOIN public.league_participants p ON p.id = t.participant_id
    WHERE p.league_id = p_league_id AND p.status = 'active' ORDER BY t.id
  LOOP
    INSERT INTO public.team_budgets(team_id, remaining_budget) VALUES(v_team.id, v_league.faab_budget)
      ON CONFLICT (team_id) DO NOTHING;
    PERFORM public.recalculate_team_score_with_counterpicks(v_team.id);
  END LOOP;
  UPDATE public.leagues SET status = 'active' WHERE id = p_league_id RETURNING * INTO v_league;
  PERFORM public.enqueue_draft_notification(p_league_id, 'active:' || p_league_id, 'league_activated');
  RETURN v_league;
END;
$$;
