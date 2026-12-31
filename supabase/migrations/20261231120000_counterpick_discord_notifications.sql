-- Counterpick rounds now post to Discord like the main draft: when the round
-- opens and after every counterpick, with the next team on the clock. Both
-- functions below are unchanged apart from the enqueue_draft_notification calls.
ALTER TABLE public.draft_notification_outbox DROP CONSTRAINT draft_notification_outbox_kind_check;
ALTER TABLE public.draft_notification_outbox ADD CONSTRAINT draft_notification_outbox_kind_check
  CHECK (kind IN ('draft_started', 'draft_pick', 'counterpicks_started', 'counterpick', 'league_activated'));

CREATE OR REPLACE FUNCTION public.commit_counterpick(p_league_id UUID, p_user_id UUID, p_movie_id UUID, p_expected_pick INTEGER, p_request_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_league public.leagues; v_request public.draft_submissions; v_turn RECORD; v_count INTEGER;
  v_target public.team_holdings; v_pick public.counterpicks; v_next UUID; v_complete BOOLEAN;
BEGIN
  v_league := public.lock_draft_league(p_league_id, p_user_id);
  IF NOT EXISTS(SELECT 1 FROM public.movies WHERE id = p_movie_id) THEN RAISE EXCEPTION 'Movie not found' USING ERRCODE = 'PT404'; END IF;
  v_request := public.reserve_draft_submission(p_league_id, p_user_id, p_movie_id, p_expected_pick, p_request_id, 'counterpick');
  IF v_request.result_id IS NOT NULL THEN RETURN public.draft_submission_response(p_request_id, TRUE); END IF;
  IF v_league.status IS DISTINCT FROM 'counterpicking' THEN
    RAISE EXCEPTION 'Counterpick round is not accepting picks' USING ERRCODE = 'PT409';
  END IF;
  SELECT count(*) INTO v_count FROM public.counterpicks WHERE league_id = p_league_id AND phase = 'draft';
  IF v_count + 1 <> p_expected_pick THEN RAISE EXCEPTION 'The counterpick round has advanced. Review the latest turn.' USING ERRCODE = 'PT409'; END IF;
  SELECT * INTO v_turn FROM public.get_next_counterpick_turn(p_league_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Counterpick round is complete' USING ERRCODE = 'PT409'; END IF;
  IF v_turn.user_id IS DISTINCT FROM p_user_id THEN RAISE EXCEPTION 'It is not your turn to counterpick' USING ERRCODE = 'PT403'; END IF;
  SELECT * INTO v_target FROM public.team_holdings WHERE league_id = p_league_id AND movie_id = p_movie_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Movie not found in this league draft' USING ERRCODE = 'PT404'; END IF;
  IF v_target.team_id = v_turn.team_id THEN RAISE EXCEPTION 'Cannot counterpick your own movie' USING ERRCODE = 'PT400'; END IF;
  IF v_target.counterpicked_by_team_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM public.counterpicks WHERE league_id = p_league_id AND movie_id = p_movie_id
  ) THEN RAISE EXCEPTION 'This movie has already been counterpicked' USING ERRCODE = 'PT409'; END IF;
  IF v_target.release_date IS NULL OR v_target.release_date < (now() AT TIME ZONE 'UTC')::DATE
    OR extract(YEAR FROM v_target.release_date) < v_league.season_year THEN
    RAISE EXCEPTION 'Cannot counterpick this movie: movie is no longer eligible' USING ERRCODE = 'PT400';
  END IF;
  INSERT INTO public.counterpicks(league_id, counterpicker_team_id, target_team_id, movie_id, draft_pick_id, pickup_id, pick_order, phase, fantasy_points)
    VALUES(p_league_id, v_turn.team_id, v_target.team_id, p_movie_id,
      CASE WHEN v_target.source = 'draft' THEN v_target.holding_id END,
      CASE WHEN v_target.source = 'pickup' THEN v_target.holding_id END, p_expected_pick, 'draft', -v_target.fantasy_points)
    RETURNING * INTO v_pick;
  IF v_target.source = 'draft' THEN
    UPDATE public.draft_picks SET counterpicked_by_team_id = v_turn.team_id WHERE id = v_target.holding_id;
  ELSE
    UPDATE public.pickups SET counterpicked_by_team_id = v_turn.team_id WHERE id = v_target.holding_id;
  END IF;
  UPDATE public.draft_submissions SET result_id = v_pick.id WHERE request_id = p_request_id;
  SELECT team_id INTO v_next FROM public.get_next_counterpick_turn(p_league_id);
  v_complete := NOT FOUND;
  -- Queue selection before activation so channel delivery follows transaction order.
  PERFORM public.enqueue_draft_notification(p_league_id, 'counterpick:' || v_pick.id, 'counterpick',
    jsonb_build_object('counterpick_id', v_pick.id, 'next_team_id', v_next));
  IF v_complete THEN PERFORM public.activate_drafted_league(p_league_id); END IF;
  RETURN public.draft_submission_response(p_request_id, FALSE);
END;
$$;

CREATE OR REPLACE FUNCTION public.transition_draft_phase(p_league_id UUID, p_user_id UUID, p_action TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_league public.leagues; v_next JSONB;
BEGIN
  v_league := public.lock_draft_league(p_league_id, p_user_id, TRUE);
  IF p_action NOT IN ('start_counterpicks', 'skip_counterpicks', 'end_counterpicks') OR p_action IS NULL THEN
    RAISE EXCEPTION 'Invalid draft phase action' USING ERRCODE = 'PT400';
  END IF;
  -- Idempotent explicit owner actions also survive a lost response.
  IF p_action = 'start_counterpicks' AND v_league.status = 'counterpicking' THEN
    SELECT to_jsonb(n) INTO v_next FROM public.get_next_counterpick_turn(p_league_id) n;
  ELSIF p_action IN ('skip_counterpicks', 'end_counterpicks') AND v_league.status = 'active' THEN
    NULL;
  ELSE
    IF v_league.status IS DISTINCT FROM (CASE WHEN p_action = 'end_counterpicks' THEN 'counterpicking' ELSE 'drafting' END) THEN
      RAISE EXCEPTION 'League status has changed, please refresh' USING ERRCODE = 'PT409';
    END IF;
    IF coalesce(v_league.draft_counterpick_slots, 0) = 0 THEN
      RAISE EXCEPTION 'League has no counterpick slots configured' USING ERRCODE = 'PT400';
    END IF;
    PERFORM public.require_draft_complete(p_league_id);
    IF p_action = 'start_counterpicks' THEN
      UPDATE public.leagues SET status = 'counterpicking' WHERE id = p_league_id RETURNING * INTO v_league;
      SELECT to_jsonb(n) INTO v_next FROM public.get_next_counterpick_turn(p_league_id) n;
      IF v_next IS NULL THEN RAISE EXCEPTION 'Counterpick round is complete' USING ERRCODE = 'PT409'; END IF;
      PERFORM public.enqueue_draft_notification(p_league_id, 'counterpicks:' || p_league_id, 'counterpicks_started',
        jsonb_build_object('next_team_id', v_next->>'team_id'));
    ELSE
      v_league := public.activate_drafted_league(p_league_id);
    END IF;
  END IF;
  RETURN jsonb_build_object('league', to_jsonb(v_league), 'first_pick', v_next, 'round_complete', v_league.status = 'active');
END;
$$;
