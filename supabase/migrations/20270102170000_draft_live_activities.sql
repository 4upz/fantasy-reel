-- Draft Live Activities on iOS (docs/IOS-LIVE-ACTIVITY-PLAN.md).
--
--   live_activity_start_tokens  ActivityKit push-to-start token per phone, so
--                               the server can start an activity (draft start,
--                               your turn after iOS ended the last one).
--   live_activity_tokens        The update token of each running activity, per
--                               phone and league, with what was last pushed.
--   live_activity_starts        One row per player, league and moment a start
--                               was sent, so nobody is started twice.
--
-- Pushing is `_shared/draft-live-activity.ts` (state-based: it compares what an
-- activity shows with what it should show). All three tables are service-role
-- only; the app registers through the RPCs below. Gated by the
-- `draft_live_activity` flag and `push_preferences.draft_live_activity`.

-- ============================================================================
-- 1. Tokens
-- ============================================================================

CREATE TABLE public.live_activity_start_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE CHECK (token ~ '^[0-9a-f]+$' AND length(token) BETWEEN 64 AND 512),
  environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')),
  bundle_id TEXT NOT NULL CHECK (bundle_id IN ('com.fantasyreel.ios')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_registered_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_live_activity_start_tokens_user ON public.live_activity_start_tokens(user_id);
CREATE INDEX idx_live_activity_start_tokens_registered ON public.live_activity_start_tokens(last_registered_at);

CREATE TABLE public.live_activity_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  league_id UUID NOT NULL REFERENCES public.leagues(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE CHECK (token ~ '^[0-9a-f]+$' AND length(token) BETWEEN 64 AND 512),
  environment TEXT NOT NULL CHECK (environment IN ('sandbox', 'production')),
  bundle_id TEXT NOT NULL CHECK (bundle_id IN ('com.fantasyreel.ios')),
  -- iOS ends an activity 8 hours after it started; the sync starts another
  -- when it matters and forgets tokens past that.
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- The content-state JSON last pushed, so only changes are sent.
  last_state TEXT
);
CREATE INDEX idx_live_activity_tokens_league ON public.live_activity_tokens(league_id);
CREATE INDEX idx_live_activity_tokens_user ON public.live_activity_tokens(user_id);
CREATE INDEX idx_live_activity_tokens_started ON public.live_activity_tokens(started_at);

CREATE TABLE public.live_activity_starts (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  league_id UUID NOT NULL REFERENCES public.leagues(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, league_id, key)
);
CREATE INDEX idx_live_activity_starts_created ON public.live_activity_starts(created_at);

ALTER TABLE public.live_activity_start_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_activity_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.live_activity_starts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.live_activity_start_tokens, public.live_activity_tokens, public.live_activity_starts
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.live_activity_start_tokens, public.live_activity_tokens,
  public.live_activity_starts TO service_role;

COMMENT ON TABLE public.live_activity_start_tokens IS
  'ActivityKit push-to-start tokens of signed-in iPhones. Service role only; clients use register_live_activity_start_token.';
COMMENT ON TABLE public.live_activity_tokens IS
  'Update tokens of running draft Live Activities, per phone and league. Service role only; clients use register_live_activity_token.';

-- The phone's push-to-start token (signing in as someone else moves it).
CREATE FUNCTION public.register_live_activity_start_token(p_token TEXT, p_environment TEXT, p_bundle_id TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user UUID := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in to use Live Activities' USING ERRCODE = 'PT401';
  END IF;
  INSERT INTO public.live_activity_start_tokens (user_id, token, environment, bundle_id)
  VALUES (v_user, lower(p_token), p_environment, p_bundle_id)
  ON CONFLICT (token) DO UPDATE
  SET user_id = EXCLUDED.user_id, environment = EXCLUDED.environment,
      bundle_id = EXCLUDED.bundle_id, last_registered_at = now();
  -- Keep the 10 most recent phones, as push_devices does.
  DELETE FROM public.live_activity_start_tokens
  WHERE user_id = v_user AND id NOT IN (
    SELECT id FROM public.live_activity_start_tokens WHERE user_id = v_user
    ORDER BY last_registered_at DESC LIMIT 10
  );
END;
$$;
REVOKE ALL ON FUNCTION public.register_live_activity_start_token(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_live_activity_start_token(TEXT, TEXT, TEXT) TO authenticated;

-- A running activity's update token. Only an active member of the league may
-- follow its draft. `p_started_at` is when the activity began on the phone (the
-- token can change and be registered again later).
-- p_device_token is the same phone's notification token (push_devices.token).
-- When a new activity registers soon after an on-the-clock push-to-start, it
-- has shown on that phone, whose "your turn" push is then skipped: the start's
-- alert already said it. Nothing is skipped on the phone's word alone before
-- the activity exists, so a phone with Live Activities off still gets its push.
CREATE FUNCTION public.register_live_activity_token(
  p_league_id UUID, p_token TEXT, p_environment TEXT, p_bundle_id TEXT, p_started_at TIMESTAMPTZ DEFAULT NULL,
  p_device_token TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user UUID := (SELECT auth.uid());
  v_started TIMESTAMPTZ := LEAST(COALESCE(p_started_at, now()), now());
  v_new BOOLEAN;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in to use Live Activities' USING ERRCODE = 'PT401';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.league_participants
    WHERE league_id = p_league_id AND user_id = v_user AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'Only league members can follow this draft' USING ERRCODE = 'PT403';
  END IF;
  INSERT INTO public.live_activity_tokens (user_id, league_id, token, environment, bundle_id, started_at)
  VALUES (v_user, p_league_id, lower(p_token), p_environment, p_bundle_id, v_started)
  ON CONFLICT (token) DO UPDATE
  SET user_id = EXCLUDED.user_id, league_id = EXCLUDED.league_id, environment = EXCLUDED.environment,
      bundle_id = EXCLUDED.bundle_id,
      started_at = LEAST(public.live_activity_tokens.started_at, EXCLUDED.started_at)
  RETURNING (xmax = 0) INTO v_new;
  IF v_new AND p_device_token IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.live_activity_starts
    WHERE user_id = v_user AND league_id = p_league_id AND key LIKE '%:turn:%'
      AND created_at > now() - interval '10 minutes'
  ) THEN
    PERFORM public.skip_draft_turn_pushes(v_user, p_league_id, ARRAY[lower(p_device_token)]);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.register_live_activity_token(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_live_activity_token(UUID, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT) TO authenticated;

-- Sign-out: forget this phone's tokens while the session is still valid.
CREATE FUNCTION public.unregister_live_activity_tokens(p_tokens TEXT[])
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  DELETE FROM public.live_activity_start_tokens
  WHERE user_id = (SELECT auth.uid()) AND token IN (SELECT lower(t) FROM unnest(p_tokens) t);
  DELETE FROM public.live_activity_tokens
  WHERE user_id = (SELECT auth.uid()) AND token IN (SELECT lower(t) FROM unnest(p_tokens) t);
$$;
REVOKE ALL ON FUNCTION public.unregister_live_activity_tokens(TEXT[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unregister_live_activity_tokens(TEXT[]) TO authenticated;

-- The player swiped a running draft activity away: forget its token and start
-- no new one for this league's draft (the 'dismissed' key is checked before
-- every push-to-start). It lasts for this league's draft and its counterpick round.
-- Only a token the server still holds counts: an activity the server ended
-- (switch or flag off, the draft reset) has already lost its row, so its
-- removal from the screen isn't mistaken for the player's swipe.
-- p_missing: the app didn't see the swipe (it wasn't running) and found the
-- activity gone at its next launch or return. That counts only while the
-- activity was young enough not to have been ended by iOS's 8-hour limit.
CREATE FUNCTION public.dismiss_live_activity(p_league_id UUID, p_token TEXT, p_missing BOOLEAN DEFAULT FALSE)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_user UUID := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in to use Live Activities' USING ERRCODE = 'PT401';
  END IF;
  DELETE FROM public.live_activity_tokens
  WHERE user_id = v_user AND league_id = p_league_id AND token = lower(p_token)
    AND (NOT p_missing OR started_at > now() - interval '7 hours 30 minutes');
  IF FOUND AND EXISTS (
    SELECT 1 FROM public.league_participants
    WHERE league_id = p_league_id AND user_id = v_user AND status = 'active'
  ) THEN
    INSERT INTO public.live_activity_starts (user_id, league_id, key) VALUES (v_user, p_league_id, 'dismissed')
    ON CONFLICT DO NOTHING;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.dismiss_live_activity(UUID, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dismiss_live_activity(UUID, TEXT, BOOLEAN) TO authenticated;

-- ============================================================================
-- 2. What the sync needs (service role)
-- ============================================================================

-- True the first time a start is claimed for (player, league, moment).
CREATE FUNCTION public.claim_live_activity_start(p_user_id UUID, p_league_id UUID, p_key TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.live_activity_starts (user_id, league_id, key) VALUES (p_user_id, p_league_id, p_key)
  ON CONFLICT DO NOTHING;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_live_activity_start(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_live_activity_start(UUID, UUID, TEXT) TO service_role;

-- A push-to-start on the player's turn carries its own alert, which says the
-- same as the draft_turn notification queued in the pick's transaction. Skip
-- that notification's pushes still waiting to go, so the phone alerts once.
-- Called by register_live_activity_token once the started activity has
-- shown, for that phone only (p_device_tokens: push_devices tokens); an iPad
-- or second phone still gets its "your turn" push. A push already sent by
-- then means two alerts, never none.
-- Leased rows are already on their way and are left alone. The in-app
-- notification itself stays.
CREATE FUNCTION public.skip_draft_turn_pushes(p_user_id UUID, p_league_id UUID, p_device_tokens TEXT[])
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  UPDATE public.push_outbox o
  SET status = 'skipped', finished_at = now(), last_error = 'sent as a Live Activity start',
      lease_token = NULL, leased_until = NULL
  FROM public.notifications n, public.push_devices d
  WHERE o.notification_id = n.id
    AND d.id = o.device_id AND d.token = ANY(p_device_tokens)
    AND o.user_id = p_user_id AND o.status = 'pending'
    AND (o.leased_until IS NULL OR o.leased_until < now())
    AND n.user_id = p_user_id AND n.league_id = p_league_id AND n.type = 'draft_turn'
    AND n.created_at > now() - interval '10 minutes';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.skip_draft_turn_pushes(UUID, UUID, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.skip_draft_turn_pushes(UUID, UUID, TEXT[]) TO service_role;

-- ============================================================================
-- 3. Switches
-- ============================================================================

-- Per person, under Account > Push Notifications. Like the other switches, no
-- row means on.
ALTER TABLE public.push_preferences ADD COLUMN draft_live_activity BOOLEAN NOT NULL DEFAULT TRUE;

INSERT INTO public.feature_flags (key, enabled, config, description) VALUES (
  'draft_live_activity', FALSE, '{}'::jsonb,
  'Draft Live Activities on iPhone: the Lock Screen and Dynamic Island follow a league''s draft and the player''s turn. Turning this off ends every running draft Live Activity within about a minute and starts no new ones; nothing else changes. Add config.series_ids (a list of league series ids) to allow only those leagues.'
) ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- 4. Retention: purge_expired_data as of 20270101130000, plus the new tables
-- ============================================================================

CREATE OR REPLACE FUNCTION public.purge_expired_data(p_batch_size integer DEFAULT 5000)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_notification_log integer;
  v_invitations integer;
  v_notifications integer;
  v_outbox integer;
  v_discord_log integer;
  v_push_outbox integer;
  v_push_devices integer;
  v_projection_snapshots integer;
  v_live_activity_tokens integer;
  v_live_activity_start_tokens integer;
  v_live_activity_starts integer;
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 THEN
    RAISE EXCEPTION 'purge_expired_data: p_batch_size must be positive';
  END IF;

  DELETE FROM notification_log
  WHERE id IN (
    SELECT id FROM notification_log
    WHERE created_at < now() - interval '90 days'
    LIMIT p_batch_size
  );
  GET DIAGNOSTICS v_notification_log = ROW_COUNT;

  DELETE FROM invitations
  WHERE id IN (
    SELECT i.id
    FROM invitations i
    LEFT JOIN leagues l ON l.id = i.league_id
    WHERE (
        i.status IN ('declined', 'cancelled', 'expired')
        AND COALESCE(i.responded_at, i.updated_at, i.sent_at, i.created_at) < now() - interval '30 days'
      )
      OR (
        i.status = 'pending'
        AND i.expires_at < now() - interval '30 days'
      )
      OR (
        i.status = 'accepted'
        AND l.status = 'completed'
        AND l.completed_at < now() - interval '30 days'
      )
    LIMIT p_batch_size
  );
  GET DIAGNOSTICS v_invitations = ROW_COUNT;

  DELETE FROM notifications
  WHERE id IN (
    SELECT id FROM notifications
    WHERE (read_at IS NOT NULL AND created_at < now() - interval '90 days')
       OR created_at < now() - interval '180 days'
    LIMIT p_batch_size
  );
  GET DIAGNOSTICS v_notifications = ROW_COUNT;

  -- The outbox's UNIQUE (channel_id, event_key) is also its dedupe: a row is
  -- only safe to drop once its league can no longer enqueue draft events.
  DELETE FROM draft_notification_outbox
  WHERE id IN (
    SELECT o.id
    FROM draft_notification_outbox o
    JOIN leagues l ON l.id = o.league_id
    WHERE l.status IN ('active', 'completed')
      AND (
        (o.status IN ('sent', 'skipped') AND COALESCE(o.delivered_at, o.created_at) < now() - interval '7 days')
        OR (o.status = 'failed' AND o.created_at < now() - interval '30 days')
      )
    LIMIT p_batch_size
  );
  GET DIAGNOSTICS v_outbox = ROW_COUNT;

  -- These rows stop release-day, notable-miss and season-end posts from being
  -- sent twice, so they stay for as long as their season can still post.
  DELETE FROM discord_notification_log
  WHERE id IN (
    SELECT d.id
    FROM discord_notification_log d
    JOIN leagues l ON l.id = d.league_id
    WHERE l.status = 'completed'
      AND l.completed_at < now() - interval '90 days'
      AND d.created_at < now() - interval '90 days'
    LIMIT p_batch_size
  );
  GET DIAGNOSTICS v_discord_log = ROW_COUNT;

  UPDATE push_outbox
  SET status = 'expired', finished_at = now(), lease_token = NULL, leased_until = NULL
  WHERE status = 'pending'
    AND created_at < now() - interval '3 hours'
    AND (leased_until IS NULL OR leased_until < now());

  DELETE FROM push_outbox
  WHERE id IN (
    SELECT id FROM push_outbox
    WHERE status <> 'pending' AND created_at < now() - interval '7 days'
    LIMIT p_batch_size
  );
  GET DIAGNOSTICS v_push_outbox = ROW_COUNT;

  DELETE FROM push_devices
  WHERE id IN (
    SELECT id FROM push_devices
    WHERE last_registered_at < now() - interval '180 days'
    LIMIT p_batch_size
  );
  GET DIAGNOSTICS v_push_devices = ROW_COUNT;

  DELETE FROM movie_projection_snapshots
  WHERE (tmdb_id, week, includes_early_reviews) IN (
    SELECT tmdb_id, week, includes_early_reviews FROM movie_projection_snapshots
    WHERE captured_on < current_date - interval '5 years'
    LIMIT p_batch_size
  );
  GET DIAGNOSTICS v_projection_snapshots = ROW_COUNT;

  -- Draft Live Activities: iOS ends an activity 8 hours after it starts, so
  -- its token is dead well before 12 hours (the sync deletes them sooner);
  -- push-to-start tokens follow device tokens (180 days without opening the
  -- app); start receipts only need to outlive the draft moment they dedupe.
  DELETE FROM live_activity_tokens
  WHERE id IN (
    SELECT id FROM live_activity_tokens
    WHERE started_at < now() - interval '12 hours'
    LIMIT p_batch_size
  );
  GET DIAGNOSTICS v_live_activity_tokens = ROW_COUNT;

  DELETE FROM live_activity_start_tokens
  WHERE id IN (
    SELECT id FROM live_activity_start_tokens
    WHERE last_registered_at < now() - interval '180 days'
    LIMIT p_batch_size
  );
  GET DIAGNOSTICS v_live_activity_start_tokens = ROW_COUNT;

  DELETE FROM live_activity_starts
  WHERE (user_id, league_id, key) IN (
    SELECT user_id, league_id, key FROM live_activity_starts
    WHERE created_at < now() - interval '30 days'
    LIMIT p_batch_size
  );
  GET DIAGNOSTICS v_live_activity_starts = ROW_COUNT;

  RETURN jsonb_build_object(
    'notification_log', v_notification_log,
    'invitations', v_invitations,
    'notifications', v_notifications,
    'draft_notification_outbox', v_outbox,
    'discord_notification_log', v_discord_log,
    'push_outbox', v_push_outbox,
    'push_devices', v_push_devices,
    'movie_projection_snapshots', v_projection_snapshots,
    'live_activity_tokens', v_live_activity_tokens,
    'live_activity_start_tokens', v_live_activity_start_tokens,
    'live_activity_starts', v_live_activity_starts,
    'more_remaining', GREATEST(
      v_notification_log, v_invitations, v_notifications, v_outbox, v_discord_log, v_push_outbox, v_push_devices,
      v_projection_snapshots, v_live_activity_tokens, v_live_activity_start_tokens, v_live_activity_starts
    ) >= p_batch_size
  );
END;
$$;
REVOKE ALL ON FUNCTION public.purge_expired_data(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_data(integer) TO service_role;

