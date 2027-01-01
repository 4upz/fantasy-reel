-- ============================================================================
-- Movie Projections (Beta) -- live accuracy tracking
--
-- movie_projections holds one row per movie that the daily refresh rewrites
-- until release, so the only projection left to judge is the release-eve one,
-- often already updated with that week's reviews. That cannot say how good a
-- projection made a month out was, which is what a draft or a bid relies on.
--
-- movie_projection_snapshots keeps the history: the refresh stores the first
-- projection of each ISO week for every movie still to open, once without
-- early reviews and once with (a movie's first early-review week keeps both).
-- That bounds a movie to two rows a week. Rows with early reviews also keep the
-- Beta prior they were updated from, so the early-review discount can be
-- refitted from early-versus-final pairs.
--
-- projection_accuracy joins each snapshot to the movie's Tomatometer once it
-- has released. fit-projection-model summarizes it into job_runs.metadata
-- and alerts ops when live accuracy drifts.
--
-- Service role only, like every projections table.
-- ============================================================================

CREATE TABLE movie_projection_snapshots (
  tmdb_id                integer NOT NULL,
  week                   date NOT NULL,
  includes_early_reviews boolean NOT NULL,
  captured_on            date NOT NULL,
  release_date           date NOT NULL,
  model_version          integer NOT NULL REFERENCES projection_models(version),
  projected_rt           numeric(4,1) NOT NULL,
  baseline_rt            numeric(4,1) NOT NULL,
  range50_lo             numeric(4,1) NOT NULL,
  range50_hi             numeric(4,1) NOT NULL,
  range80_lo             numeric(4,1) NOT NULL,
  range80_hi             numeric(4,1) NOT NULL,
  p_fresh                numeric(4,3) NOT NULL,
  expected_points        numeric(6,2) NOT NULL,
  coverage               numeric(3,2) NOT NULL,
  early_rt_score         smallint,
  early_rt_reviews       integer,
  prior_alpha            double precision,
  prior_beta             double precision,
  created_at             timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tmdb_id, week, includes_early_reviews),
  CHECK (week = captured_on - (extract(isodow FROM captured_on)::integer - 1)),
  CHECK (includes_early_reviews = (early_rt_score IS NOT NULL))
);
COMMENT ON TABLE movie_projection_snapshots IS 'History of projections before release: the first projection of each ISO week per movie, without and with early reviews (so at most two rows a week). Written by the daily refresh in fit-projection-model, insert-only. Read through projection_accuracy. Service-role only.';
COMMENT ON COLUMN movie_projection_snapshots.release_date IS 'film_corpus.effective_release_date when captured. Dates move; projection_accuracy measures lead time from the current one.';
COMMENT ON COLUMN movie_projection_snapshots.prior_alpha IS 'Beta prior (alpha, beta) the early reviews updated, for refitting the early-review discount. NULL without early reviews, and on rows backfilled from movie_projections.';

CREATE INDEX idx_movie_projection_snapshots_captured ON movie_projection_snapshots (captured_on);

ALTER TABLE movie_projection_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON movie_projection_snapshots FROM PUBLIC, anon, authenticated;
GRANT ALL ON movie_projection_snapshots TO service_role;

-- Seed the history with what already exists: each cached projection made on
-- or before its movie's release day. Frozen rows are the release-eve
-- projections of the movies released since November; the rest are today's
-- projections of upcoming movies. Rows computed after release (the first fit
-- projected some September releases on Nov 1) are not forecasts, so they are
-- left out.
INSERT INTO movie_projection_snapshots (
  tmdb_id, week, includes_early_reviews, captured_on, release_date, model_version,
  projected_rt, baseline_rt, range50_lo, range50_hi, range80_lo, range80_hi,
  p_fresh, expected_points, coverage, early_rt_score, early_rt_reviews
)
SELECT
  mp.tmdb_id,
  (mp.computed_at AT TIME ZONE 'UTC')::date - (extract(isodow FROM (mp.computed_at AT TIME ZONE 'UTC'))::integer - 1),
  mp.includes_early_reviews,
  (mp.computed_at AT TIME ZONE 'UTC')::date,
  fc.effective_release_date,
  mp.model_version,
  mp.projected_rt, mp.baseline_rt, mp.range50_lo, mp.range50_hi, mp.range80_lo, mp.range80_hi,
  mp.p_fresh, mp.expected_points, mp.coverage,
  CASE WHEN mp.includes_early_reviews THEN mp.early_rt_score END,
  CASE WHEN mp.includes_early_reviews THEN mp.early_rt_reviews END
FROM movie_projections mp
JOIN film_corpus fc ON fc.tmdb_id = mp.tmdb_id
WHERE fc.effective_release_date IS NOT NULL
  AND (mp.computed_at AT TIME ZONE 'UTC')::date <= fc.effective_release_date
  AND (NOT mp.includes_early_reviews OR mp.early_rt_score IS NOT NULL)
ON CONFLICT DO NOTHING;

-- One row per snapshot whose movie has released and has a Tomatometer.
-- `settled` marks a final score (film_corpus.rt_settled_at); before that the
-- outcome is provisional and can still move a few points.
CREATE VIEW projection_accuracy WITH (security_invoker = true) AS
SELECT
  s.tmdb_id,
  fc.title,
  s.captured_on,
  fc.effective_release_date AS release_date,
  (fc.effective_release_date - s.captured_on) AS lead_days,
  CASE
    WHEN fc.effective_release_date - s.captured_on < 7 THEN 'release_week'
    WHEN fc.effective_release_date - s.captured_on < 30 THEN '1_4_weeks'
    WHEN fc.effective_release_date - s.captured_on < 90 THEN '1_3_months'
    ELSE '3_months_plus'
  END AS lead_bucket,
  s.includes_early_reviews,
  s.model_version,
  s.projected_rt,
  s.baseline_rt,
  s.range50_lo, s.range50_hi, s.range80_lo, s.range80_hi,
  s.early_rt_score, s.early_rt_reviews, s.prior_alpha, s.prior_beta,
  fc.rt_critic AS actual_rt,
  fc.rt_critic_votes AS actual_reviews,
  (fc.rt_settled_at IS NOT NULL) AS settled,
  (fc.rt_critic - s.projected_rt) AS error_rt,
  (fc.rt_critic - s.baseline_rt) AS baseline_error_rt
FROM movie_projection_snapshots s
JOIN film_corpus fc ON fc.tmdb_id = s.tmdb_id
WHERE fc.rt_critic IS NOT NULL
  AND fc.effective_release_date IS NOT NULL
  AND fc.effective_release_date <= current_date
  AND s.captured_on <= fc.effective_release_date;
COMMENT ON VIEW projection_accuracy IS 'Each pre-release projection snapshot next to the movie''s Tomatometer once it has released: error_rt = actual - projected (negative means the projection was too high), baseline_error_rt the same for the genre baseline. lead_bucket groups by days before release. settled = final score. Service-role only.';

REVOKE ALL ON projection_accuracy FROM PUBLIC, anon, authenticated;
GRANT SELECT ON projection_accuracy TO service_role;

-- Retention: snapshots hold no personal data and grow by at most two rows a
-- week per projected movie; five years is longer than any accuracy window
-- or refit needs.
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

  RETURN jsonb_build_object(
    'notification_log', v_notification_log,
    'invitations', v_invitations,
    'notifications', v_notifications,
    'draft_notification_outbox', v_outbox,
    'discord_notification_log', v_discord_log,
    'push_outbox', v_push_outbox,
    'push_devices', v_push_devices,
    'movie_projection_snapshots', v_projection_snapshots,
    'more_remaining', GREATEST(
      v_notification_log, v_invitations, v_notifications, v_outbox, v_discord_log, v_push_outbox, v_push_devices,
      v_projection_snapshots
    ) >= p_batch_size
  );
END;
$$;
REVOKE ALL ON FUNCTION public.purge_expired_data(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_expired_data(integer) TO service_role;
