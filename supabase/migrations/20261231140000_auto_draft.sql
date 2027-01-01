-- Auto-draft: a bot makes a team's draft picks and counterpicks when the
-- player, or the commissioner on their behalf, turns it on. Everything is
-- behind the `auto_draft` feature flag, which ships off.
--
-- A bot pick goes through the same commit functions as a manual one, so every
-- rule about turns, eligibility and duplicates stays in one place. What is new:
-- who has it on, which list the bot works from, and a marker on what it picked.

-- ============================================================================
-- 1. Feature flag
-- ============================================================================

INSERT INTO public.feature_flags (key, enabled, config, description) VALUES (
  'auto_draft', FALSE, '{}'::jsonb,
  'Auto-draft: a bot picks for teams that turned it on. Turning this off hides the switches, stops the bot before its next pick (picks already made stay) and gives every turn back to the player. Saved switches come back when it is turned on again; players in an open draft are notified both times. Add config.series_ids (a list of league series ids) to allow only those leagues.'
) ON CONFLICT (key) DO NOTHING;

-- Mirrors flagAllowsSeries() in _shared/feature-flags.ts: a malformed
-- series_ids fails closed.
CREATE FUNCTION private.flag_allows_series(p_enabled BOOLEAN, p_config JSONB, p_series_id UUID)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  SELECT coalesce(p_enabled AND (
    NOT p_config ? 'series_ids'
    OR (jsonb_typeof(p_config->'series_ids') = 'array' AND p_config->'series_ids' ? p_series_id::TEXT)
  ), FALSE);
$$;
REVOKE ALL ON FUNCTION private.flag_allows_series(BOOLEAN, JSONB, UUID) FROM PUBLIC, anon, authenticated;

-- The flag for one league.
CREATE FUNCTION private.auto_draft_available(p_league_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.feature_flags f, public.leagues l
    WHERE f.key = 'auto_draft' AND l.id = p_league_id
      AND private.flag_allows_series(f.enabled, f.config, l.series_id)
  );
$$;
REVOKE ALL ON FUNCTION private.auto_draft_available(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.auto_draft_available(UUID) TO authenticated, service_role;

-- ============================================================================
-- 2. Switches
-- ============================================================================

-- No row: off. Teams belong to one season, so next season starts with it off.
CREATE TABLE public.team_auto_draft (
  team_id UUID PRIMARY KEY REFERENCES public.teams(id) ON DELETE CASCADE,
  league_id UUID NOT NULL REFERENCES public.leagues(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mode TEXT NOT NULL DEFAULT 'wishlist' CHECK (mode IN ('wishlist', 'projected', 'popular')),
  -- Who last turned it on or off. Not a foreign key: accounts can be deleted.
  set_by UUID,
  -- The turn ('draft:12') people were last told the bot is stuck on.
  stuck_turn TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_team_auto_draft_league_on ON public.team_auto_draft(league_id) WHERE enabled;

ALTER TABLE public.team_auto_draft ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.team_auto_draft FROM PUBLIC, anon, authenticated;
-- League-mates see who has it on. `mode` is left out: which list a player uses
-- would tell opponents how to draft around them. The player reads their own
-- through the get-auto-draft function.
GRANT SELECT (team_id, league_id, enabled, set_by, updated_at) ON public.team_auto_draft TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.team_auto_draft TO service_role;

-- The flag is part of the policy so that turning it off clears every switch
-- and tag from the app without the frontend having to know about flags.
CREATE POLICY "League members can see who is auto-drafting" ON public.team_auto_draft
  FOR SELECT TO authenticated
  USING (public.is_league_member(league_id) AND private.auto_draft_available(league_id));

ALTER PUBLICATION supabase_realtime ADD TABLE public.team_auto_draft;

CREATE FUNCTION private.team_is_auto_drafting(p_team_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.team_auto_draft a
    WHERE a.team_id = p_team_id AND a.enabled AND private.auto_draft_available(a.league_id)
  );
$$;
REVOKE ALL ON FUNCTION private.team_is_auto_drafting(UUID) FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA private TO service_role;
GRANT EXECUTE ON FUNCTION private.team_is_auto_drafting(UUID) TO service_role;

-- ============================================================================
-- 3. Wishlist ranking
-- ============================================================================

-- Kept apart from wishlisted_movies because a shared wishlist is readable by
-- league-mates, and the order someone wants movies in must never be. The
-- foreign key removes the rank with the wishlist item, and so with the account.
CREATE TABLE public.wishlist_ranks (
  user_id UUID NOT NULL,
  tmdb_id INTEGER NOT NULL,
  position INTEGER NOT NULL CHECK (position > 0),
  PRIMARY KEY (user_id, tmdb_id),
  FOREIGN KEY (user_id, tmdb_id) REFERENCES public.wishlisted_movies(user_id, tmdb_id) ON DELETE CASCADE
);

ALTER TABLE public.wishlist_ranks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wishlist_ranks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.wishlist_ranks TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wishlist_ranks TO service_role;
CREATE POLICY "Users can read their own wishlist ranking" ON public.wishlist_ranks
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

-- Replaces the caller's whole ranking, first item first. Movies no longer on
-- the wishlist are skipped, so a removal in another tab cannot fail the save.
CREATE FUNCTION public.set_wishlist_ranking(p_tmdb_ids INTEGER[])
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_user UUID := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = 'PT401'; END IF;
  IF coalesce(cardinality(p_tmdb_ids), 0) > 500 THEN
    RAISE EXCEPTION 'A ranking can hold at most 500 movies' USING ERRCODE = 'PT400';
  END IF;
  -- Two tabs saving at once: the later save wins whole, never a mix.
  PERFORM pg_advisory_xact_lock(hashtextextended('wishlist_ranks:' || v_user::TEXT, 0));
  DELETE FROM public.wishlist_ranks WHERE user_id = v_user;
  INSERT INTO public.wishlist_ranks (user_id, tmdb_id, position)
  SELECT v_user, r.tmdb_id, row_number() OVER (ORDER BY r.first_seen)
  FROM (
    SELECT u.tmdb_id, min(u.ord) AS first_seen
    FROM unnest(p_tmdb_ids) WITH ORDINALITY u(tmdb_id, ord)
    GROUP BY u.tmdb_id
  ) r
  JOIN public.wishlisted_movies w ON w.user_id = v_user AND w.tmdb_id = r.tmdb_id;
END;
$$;
REVOKE ALL ON FUNCTION public.set_wishlist_ranking(INTEGER[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_wishlist_ranking(INTEGER[]) TO authenticated;

-- ============================================================================
-- 4. Marker on what the bot picked
-- ============================================================================

ALTER TABLE public.draft_picks ADD COLUMN auto_drafted BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.counterpicks ADD COLUMN auto_drafted BOOLEAN NOT NULL DEFAULT FALSE;

-- ============================================================================
-- 5. Whose turn it is, for the bot
-- ============================================================================

-- The turn the bot should play in this league, or no row when the team on the
-- clock picks for itself. `wait_ms` is what is left of a short pause measured
-- from when the turn began, so people can follow the board and several runners
-- working on one league still keep the same pace. It goes negative once the turn
-- is overdue, down to an hour, so the bot can tell a stuck turn from a new one.
CREATE FUNCTION public.get_auto_draft_turn(p_league_id UUID)
RETURNS TABLE(phase TEXT, team_id UUID, user_id UUID, mode TEXT, expected_pick INTEGER, wait_ms INTEGER)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_status TEXT; v_phase_at TIMESTAMPTZ; v_team UUID; v_user UUID; v_count INTEGER;
  v_last TIMESTAMPTZ; v_switch public.team_auto_draft;
BEGIN
  SELECT l.status, l.updated_at INTO v_status, v_phase_at FROM public.leagues l WHERE l.id = p_league_id;
  IF v_status = 'drafting' THEN
    SELECT n.team_id, n.user_id INTO v_team, v_user FROM public.get_next_draft_pick(p_league_id) n;
    SELECT count(*), max(p.picked_at) INTO v_count, v_last FROM public.draft_picks p WHERE p.league_id = p_league_id;
  ELSIF v_status = 'counterpicking' THEN
    SELECT n.team_id, n.user_id INTO v_team, v_user FROM public.get_next_counterpick_turn(p_league_id) n;
    SELECT count(*), max(c.created_at) INTO v_count, v_last FROM public.counterpicks c
    WHERE c.league_id = p_league_id AND c.phase = 'draft';
  END IF;
  IF v_team IS NULL OR NOT private.team_is_auto_drafting(v_team) THEN RETURN; END IF;
  SELECT * INTO v_switch FROM public.team_auto_draft a WHERE a.team_id = v_team;
  RETURN QUERY SELECT CASE v_status WHEN 'drafting' THEN 'draft' ELSE 'counterpick' END, v_team, v_user, v_switch.mode,
    v_count + 1,
    greatest(-3600000, ceil(extract(EPOCH FROM
      -- The first turn of a phase has no earlier pick to count from.
      greatest(coalesce(v_last, v_phase_at), CASE WHEN v_count = 0 THEN v_phase_at END, v_switch.updated_at)
      + INTERVAL '5 seconds' - now()) * 1000))::INTEGER;
END;
$$;
REVOKE ALL ON FUNCTION public.get_auto_draft_turn(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_auto_draft_turn(UUID) TO service_role;

-- Leagues where the bot is on the clock, for the once-a-minute worker.
CREATE FUNCTION public.get_auto_draft_leagues()
RETURNS TABLE(league_id UUID)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT l.id FROM public.leagues l
  WHERE l.status IN ('drafting', 'counterpicking')
    AND EXISTS (SELECT 1 FROM public.team_auto_draft a WHERE a.league_id = l.id AND a.enabled)
    AND EXISTS (SELECT 1 FROM public.get_auto_draft_turn(l.id));
$$;
REVOKE ALL ON FUNCTION public.get_auto_draft_leagues() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_auto_draft_leagues() TO service_role;

-- ============================================================================
-- 6. Committing a bot pick
-- ============================================================================

-- Takes the draft lock before checking the switch. set_auto_draft() takes the
-- same lock, so once someone has turned auto-draft off no pick can follow.
CREATE FUNCTION public.commit_auto_draft_pick(
  p_league_id UUID, p_team_id UUID, p_movie_id UUID, p_expected_pick INTEGER, p_phase TEXT, p_request_id UUID
) RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_user UUID; v_result JSONB;
BEGIN
  SELECT p.user_id INTO v_user FROM public.teams t JOIN public.league_participants p ON p.id = t.participant_id
  WHERE t.id = p_team_id AND p.league_id = p_league_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found in this league' USING ERRCODE = 'PT404'; END IF;
  PERFORM public.lock_draft_league(p_league_id, v_user);
  IF NOT private.team_is_auto_drafting(p_team_id) THEN
    RAISE EXCEPTION 'Auto-draft is off for this team' USING ERRCODE = 'PT409';
  END IF;
  IF p_phase = 'draft' THEN
    v_result := public.commit_draft_pick(p_league_id, v_user, p_movie_id, p_expected_pick, p_request_id);
    UPDATE public.draft_picks SET auto_drafted = TRUE WHERE id = (v_result->'pick'->>'id')::UUID;
  ELSIF p_phase = 'counterpick' THEN
    v_result := public.commit_counterpick(p_league_id, v_user, p_movie_id, p_expected_pick, p_request_id);
    UPDATE public.counterpicks SET auto_drafted = TRUE WHERE id = (v_result->'counterpick'->>'id')::UUID;
  ELSE
    RAISE EXCEPTION 'Unknown draft phase' USING ERRCODE = 'PT400';
  END IF;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.commit_auto_draft_pick(UUID, UUID, UUID, INTEGER, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_auto_draft_pick(UUID, UUID, UUID, INTEGER, TEXT, UUID) TO service_role;

-- ============================================================================
-- 7. Notifications
-- ============================================================================

-- As before (20261018120100), except that a team whose picks are made for it is
-- not told it is on the clock.
CREATE OR REPLACE FUNCTION public.notify_draft_turn(p_league_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_league public.leagues;
  v_user UUID;
  v_team UUID;
  v_round INTEGER;
  v_pick INTEGER;
BEGIN
  SELECT * INTO v_league FROM public.leagues WHERE id = p_league_id;
  IF v_league.status = 'drafting' THEN
    SELECT n.user_id, n.team_id, n.round, n.pick_number INTO v_user, v_team, v_round, v_pick
    FROM public.get_next_draft_pick(p_league_id) n;
    IF v_user IS NULL OR private.team_is_auto_drafting(v_team) THEN RETURN; END IF;
    INSERT INTO public.notifications (user_id, league_id, type, title, body, data)
    VALUES (v_user, p_league_id, 'draft_turn', 'You''re on the clock',
      format('It''s your pick in %s: round %s, pick %s.', v_league.name, v_round, v_pick),
      jsonb_build_object('phase', 'draft', 'round', v_round, 'pick_number', v_pick));
  ELSIF v_league.status = 'counterpicking' THEN
    SELECT n.user_id, n.team_id, n.round, n.pick_number INTO v_user, v_team, v_round, v_pick
    FROM public.get_next_counterpick_turn(p_league_id) n;
    IF v_user IS NULL OR private.team_is_auto_drafting(v_team) THEN RETURN; END IF;
    INSERT INTO public.notifications (user_id, league_id, type, title, body, data)
    VALUES (v_user, p_league_id, 'draft_turn', 'Your counterpick',
      format('It''s your turn to counterpick in %s.', v_league.name),
      jsonb_build_object('phase', 'counterpick', 'round', v_round, 'pick_number', v_pick));
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'notify_draft_turn failed for league %: %', p_league_id, SQLERRM;
END;
$$;

-- Tells the player and the commissioner, once per turn, that the bot cannot
-- pick: nothing is left, or movies cannot be looked up and it is still trying.
-- These notes reuse the draft_turn type: they need the same person to open the
-- same page, and an app that predates auto-draft still shows and pushes them.
CREATE FUNCTION public.report_auto_draft_stuck(p_league_id UUID, p_team_id UUID, p_turn TEXT, p_lookup_failed BOOLEAN DEFAULT FALSE)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_league public.leagues; v_team TEXT; v_player UUID; v_counterpicks BOOLEAN;
BEGIN
  UPDATE public.team_auto_draft SET stuck_turn = p_turn
  WHERE team_id = p_team_id AND league_id = p_league_id AND enabled AND stuck_turn IS DISTINCT FROM p_turn;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  SELECT * INTO v_league FROM public.leagues WHERE id = p_league_id;
  SELECT t.name, p.user_id INTO v_team, v_player
  FROM public.teams t JOIN public.league_participants p ON p.id = t.participant_id WHERE t.id = p_team_id;
  v_counterpicks := v_league.status = 'counterpicking';

  INSERT INTO public.notifications (user_id, league_id, type, title, body, data)
  SELECT note.user_id, p_league_id, 'draft_turn', 'Auto-draft needs you', note.body,
    jsonb_build_object('reason', 'auto_draft_stuck', 'team_id', p_team_id)
  FROM (VALUES
    (v_player, CASE
      WHEN p_lookup_failed THEN format('Auto-draft cannot look up movies for your turn in %s right now. It keeps trying, or you can pick for yourself.', v_league.name)
      WHEN v_counterpicks AND v_player = v_league.owner_id THEN format('There is nothing left for you to counterpick in %s. You can end the counterpick round from the draft page.', v_league.name)
      WHEN v_counterpicks THEN format('There is nothing left for you to counterpick in %s. Your commissioner can end the counterpick round.', v_league.name)
      ELSE format('It''s your pick in %s, and auto-draft could not find a movie. Pick one yourself.', v_league.name)
    END),
    (nullif(v_league.owner_id, v_player), CASE
      WHEN p_lookup_failed THEN format('Auto-draft cannot look up movies for %s in %s right now. It keeps trying, and they can still pick for themselves.', v_team, v_league.name)
      WHEN v_counterpicks THEN format('There is nothing left for %s to counterpick in %s. You can end the counterpick round from the draft page.', v_team, v_league.name)
      ELSE format('Auto-draft could not find a movie for %s in %s. They can still pick one themselves.', v_team, v_league.name)
    END)
  ) note(user_id, body)
  WHERE note.user_id IS NOT NULL;
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.report_auto_draft_stuck(UUID, UUID, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.report_auto_draft_stuck(UUID, UUID, TEXT, BOOLEAN) TO service_role;

-- Switches outlive the flag, so a player whose draft is open hears when the bot
-- stops picking for them and, above all, when it starts again.
CREATE FUNCTION private.notify_auto_draft_flag_change()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_switch RECORD;
BEGIN
  FOR v_switch IN
    SELECT a.team_id, l.id AS league_id, l.name, p.user_id,
      private.flag_allows_series(NEW.enabled, NEW.config, l.series_id) AS on_now
    FROM public.team_auto_draft a
    JOIN public.leagues l ON l.id = a.league_id
    JOIN public.teams t ON t.id = a.team_id
    JOIN public.league_participants p ON p.id = t.participant_id AND p.status = 'active'
    WHERE a.enabled AND l.status IN ('setup', 'drafting', 'counterpicking')
      AND private.flag_allows_series(NEW.enabled, NEW.config, l.series_id)
        IS DISTINCT FROM private.flag_allows_series(OLD.enabled, OLD.config, l.series_id)
  LOOP
    IF v_switch.on_now THEN
      -- Restarts the pause before a pick, and tells open draft pages to refresh.
      UPDATE public.team_auto_draft SET stuck_turn = NULL, updated_at = now() WHERE team_id = v_switch.team_id;
      INSERT INTO public.notifications (user_id, league_id, type, title, body, data)
      VALUES (v_switch.user_id, v_switch.league_id, 'draft_turn', 'Auto-draft is back on for you',
        format('Auto-draft is available again and makes your picks in %s. Turn it off on the draft page to pick for yourself.', v_switch.name),
        jsonb_build_object('reason', 'auto_draft_on'));
    ELSE
      INSERT INTO public.notifications (user_id, league_id, type, title, body, data)
      VALUES (v_switch.user_id, v_switch.league_id, 'draft_turn', 'Auto-draft is paused',
        -- Whose turn it is cannot be read here: the turn functions refuse the
        -- role Studio edits flags with.
        format('Auto-draft is unavailable for now, so you make your own picks in %s. Open the draft page to see if it''s your turn.', v_switch.name),
        jsonb_build_object('reason', 'auto_draft_off'));
    END IF;
  END LOOP;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  -- Nothing may stop the kill switch.
  RAISE WARNING 'notify_auto_draft_flag_change failed: %', SQLERRM;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.notify_auto_draft_flag_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER notify_auto_draft_flag_change
  AFTER UPDATE ON public.feature_flags
  FOR EACH ROW WHEN (NEW.key = 'auto_draft' AND (OLD.enabled, OLD.config) IS DISTINCT FROM (NEW.enabled, NEW.config))
  EXECUTE FUNCTION private.notify_auto_draft_flag_change();

-- ============================================================================
-- 8. Turning it on and off
-- ============================================================================

-- A player controls their own switch and mode. The commissioner controls
-- anyone's switch but never sees or sets another player's mode. NULL for
-- p_enabled or p_mode leaves that part as it is.
CREATE FUNCTION public.set_auto_draft(p_league_id UUID, p_team_id UUID, p_actor UUID, p_enabled BOOLEAN, p_mode TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_league public.leagues; v_player UUID; v_was BOOLEAN; v_row public.team_auto_draft; v_turn_team UUID;
BEGIN
  v_league := public.lock_draft_league(p_league_id, p_actor);
  SELECT p.user_id INTO v_player FROM public.teams t JOIN public.league_participants p ON p.id = t.participant_id
  WHERE t.id = p_team_id AND p.league_id = p_league_id AND p.status = 'active';
  IF NOT FOUND THEN RAISE EXCEPTION 'Team not found in this league' USING ERRCODE = 'PT404'; END IF;
  IF p_actor IS DISTINCT FROM v_player AND p_actor IS DISTINCT FROM v_league.owner_id THEN
    RAISE EXCEPTION 'Only the player or the commissioner can change auto-draft for this team' USING ERRCODE = 'PT403';
  END IF;
  IF p_mode IS NOT NULL AND p_actor IS DISTINCT FROM v_player THEN
    RAISE EXCEPTION 'Only the player can choose how auto-draft picks' USING ERRCODE = 'PT403';
  END IF;
  IF v_league.status NOT IN ('setup', 'drafting', 'counterpicking') THEN
    RAISE EXCEPTION 'The draft is over' USING ERRCODE = 'PT409';
  END IF;
  IF p_enabled IS DISTINCT FROM FALSE AND NOT private.auto_draft_available(p_league_id) THEN
    RAISE EXCEPTION 'Auto-draft is not available right now' USING ERRCODE = 'PT409';
  END IF;

  v_was := coalesce((SELECT enabled FROM public.team_auto_draft WHERE team_id = p_team_id), FALSE);
  INSERT INTO public.team_auto_draft AS a (team_id, league_id, enabled, mode, set_by)
  VALUES (p_team_id, p_league_id, coalesce(p_enabled, FALSE), coalesce(p_mode, 'wishlist'), p_actor)
  ON CONFLICT (team_id) DO UPDATE SET
    enabled = coalesce(p_enabled, a.enabled),
    mode = coalesce(p_mode, a.mode),
    set_by = CASE WHEN p_enabled IS NULL THEN a.set_by ELSE p_actor END,
    stuck_turn = NULL,
    updated_at = now()
  RETURNING * INTO v_row;

  IF v_row.enabled AND NOT v_was AND p_actor IS DISTINCT FROM v_player THEN
    INSERT INTO public.notifications (user_id, league_id, type, title, body, data)
    VALUES (v_player, p_league_id, 'draft_turn', 'Auto-draft is on for you',
      format('Your commissioner turned on auto-draft for your team in %s. You can change how it picks, or turn it off and pick for yourself.', v_league.name),
      jsonb_build_object('reason', 'auto_draft_on'));
  ELSIF v_was AND NOT v_row.enabled THEN
    -- Their turn may already have started without a word to them.
    IF v_league.status = 'drafting' THEN
      SELECT n.team_id INTO v_turn_team FROM public.get_next_draft_pick(p_league_id) n;
    ELSIF v_league.status = 'counterpicking' THEN
      SELECT n.team_id INTO v_turn_team FROM public.get_next_counterpick_turn(p_league_id) n;
    END IF;
    IF p_actor IS DISTINCT FROM v_player THEN
      IF v_turn_team = p_team_id THEN
        PERFORM public.notify_draft_turn(p_league_id);
      ELSE
        INSERT INTO public.notifications (user_id, league_id, type, title, body, data)
        VALUES (v_player, p_league_id, 'draft_turn', 'Auto-draft is off for you',
          format('Your commissioner turned off auto-draft for your team in %s. You make your own picks from here.', v_league.name),
          jsonb_build_object('reason', 'auto_draft_off'));
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('team_id', v_row.team_id, 'enabled', v_row.enabled, 'mode', v_row.mode,
    'set_by', v_row.set_by, 'league_status', v_league.status);
END;
$$;
REVOKE ALL ON FUNCTION public.set_auto_draft(UUID, UUID, UUID, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_auto_draft(UUID, UUID, UUID, BOOLEAN, TEXT) TO service_role;
