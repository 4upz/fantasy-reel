-- Seasons that end before their draft does: advance_unplayed_season(), and the
-- same move inside start_draft() and activate_drafted_league().
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path = public, extensions;
SELECT no_plan();

CREATE FUNCTION pg_temp.lg(n INTEGER) RETURNS UUID LANGUAGE sql IMMUTABLE AS
$$ SELECT ('8d000000-0000-4000-8000-0000000001' || lpad(n::TEXT, 2, '0'))::UUID $$;
-- This season's year, and a stand-in for "the year before it".
CREATE FUNCTION pg_temp.yr() RETURNS INTEGER LANGUAGE sql STABLE AS
$$ SELECT extract(YEAR FROM now() AT TIME ZONE 'UTC')::INTEGER $$;
GRANT EXECUTE ON FUNCTION pg_temp.lg(INTEGER), pg_temp.yr() TO authenticated, service_role;

INSERT INTO auth.users(id, email) VALUES
  ('8d000000-0000-4000-8000-000000000001', 'unplayed-a@example.test'),
  ('8d000000-0000-4000-8000-000000000002', 'unplayed-b@example.test');

-- Everyone joins in setup; the statuses under test are set afterwards.
-- 1 setup   2 draft in play   3 abandoned draft   4 old draft of coming movies
-- 5 abandoned, no picks   6 setup, still running   7 active
-- 8 start_draft   9 activation   10 ended mid-year
INSERT INTO leagues(id, name, owner_id, status, season_year, season_end, draft_slots, draft_counterpick_slots, custom_draft_order)
SELECT pg_temp.lg(n), 'Unplayed ' || n, '8d000000-0000-4000-8000-000000000001', 'setup',
  pg_temp.yr() - 1, make_date(pg_temp.yr() - 1, 12, 31), 1, 0, TRUE
FROM generate_series(1, 10) n;
INSERT INTO league_participants(league_id, user_id, role, draft_order)
SELECT pg_temp.lg(n), u.id::UUID, u.role, u.pos
FROM generate_series(1, 10) n, (VALUES
  ('8d000000-0000-4000-8000-000000000001', 'owner', 1),
  ('8d000000-0000-4000-8000-000000000002', 'member', 2)) u(id, role, pos)
ORDER BY n, u.pos;
INSERT INTO teams(participant_id, name)
SELECT id, 'Team ' || draft_order FROM league_participants WHERE league_id IN (SELECT pg_temp.lg(n) FROM generate_series(1, 10) n);

INSERT INTO movies(id, tmdb_id, title, release_date) VALUES
  ('8d000000-0000-4000-8000-000000000201', 987680001, 'Out last year', make_date(pg_temp.yr() - 1, 12, 20)),
  ('8d000000-0000-4000-8000-000000000202', 987680002, 'Still to come', make_date(pg_temp.yr() + 1, 6, 1));

CREATE FUNCTION pg_temp.pick(n INTEGER, p_order INTEGER, p_movie UUID, p_at TIMESTAMPTZ) RETURNS VOID LANGUAGE sql AS $$
  INSERT INTO draft_picks(league_id, team_id, movie_id, round, pick_number, picked_at)
  SELECT pg_temp.lg(n), t.id, p_movie, 1, p_order, p_at
  FROM teams t JOIN league_participants p ON p.id = t.participant_id
  WHERE p.league_id = pg_temp.lg(n) AND p.draft_order = p_order;
$$;
SELECT pg_temp.pick(2, 1, '8d000000-0000-4000-8000-000000000201', now() - INTERVAL '2 days');
SELECT pg_temp.pick(3, 1, '8d000000-0000-4000-8000-000000000201', now() - INTERVAL '200 days');
SELECT pg_temp.pick(4, 1, '8d000000-0000-4000-8000-000000000202', now() - INTERVAL '200 days');
SELECT pg_temp.pick(9, 1, '8d000000-0000-4000-8000-000000000201', now() - INTERVAL '2 days');
SELECT pg_temp.pick(9, 2, '8d000000-0000-4000-8000-000000000202', now() - INTERVAL '2 days');

-- updated_at is set by a trigger, so age the rows with triggers off.
SET LOCAL session_replication_role = replica;
UPDATE leagues SET updated_at = now() - INTERVAL '200 days' WHERE id IN (SELECT pg_temp.lg(n) FROM generate_series(1, 10) n);
UPDATE leagues SET status = 'drafting' WHERE id IN (pg_temp.lg(2), pg_temp.lg(3), pg_temp.lg(4), pg_temp.lg(5), pg_temp.lg(9));
UPDATE leagues SET status = 'active' WHERE id = pg_temp.lg(7);
UPDATE leagues SET season_year = pg_temp.yr(), season_end = make_date(pg_temp.yr(), 12, 31) WHERE id = pg_temp.lg(6);
UPDATE leagues SET season_year = pg_temp.yr(), season_end = (now() AT TIME ZONE 'UTC')::DATE - 1 WHERE id = pg_temp.lg(10);
UPDATE leagues SET trade_deadline = make_date(pg_temp.yr() - 1, 11, 1), draft_start_date = now() - INTERVAL '90 days' WHERE id = pg_temp.lg(1);
SET LOCAL session_replication_role = origin;

INSERT INTO discord_channels(id, league_id, guild_id, channel_id, webhook_id, webhook_url, enabled, notify_drafts)
VALUES ('8d000000-0000-4000-8000-000000000301', pg_temp.lg(3), 'g', 'unplayed-channel', 'w', 'https://discord.com/api/webhooks/1/x', TRUE, TRUE);
INSERT INTO draft_notification_outbox(league_id, channel_id, event_key, kind, status)
VALUES (pg_temp.lg(3), '8d000000-0000-4000-8000-000000000301', 'start:' || pg_temp.lg(3), 'draft_started', 'sent');
INSERT INTO draft_submissions(request_id, league_id, user_id, movie_id, kind, expected_pick)
VALUES (gen_random_uuid(), pg_temp.lg(3), '8d000000-0000-4000-8000-000000000001', '8d000000-0000-4000-8000-000000000201', 'draft', 1);

SELECT ok(NOT has_function_privilege(r, 'advance_unplayed_season(uuid)', 'EXECUTE'), r || ' cannot move a season')
FROM unnest(ARRAY['anon', 'authenticated']) r;

SET LOCAL ROLE service_role;
CREATE TEMP TABLE result AS SELECT n, advance_unplayed_season(pg_temp.lg(n)) AS r FROM generate_series(1, 7) n
  UNION ALL SELECT 10, advance_unplayed_season(pg_temp.lg(10));
RESET ROLE;

SELECT is((SELECT r FROM result WHERE n = 1),
  jsonb_build_object('ok', TRUE, 'outcome', 'setup', 'previous_season_year', pg_temp.yr() - 1, 'season_year', pg_temp.yr()),
  'a league still in setup moves');
SELECT is((SELECT r->>'outcome' FROM result WHERE n = 2), 'draft_continued', 'a draft in play continues, old movies and all');
SELECT is((SELECT r->>'outcome' FROM result WHERE n = 3), 'draft_restarted', 'an abandoned draft with old movies restarts');
SELECT is((SELECT r->>'outcome' FROM result WHERE n = 4), 'draft_continued', 'an old draft whose movies are all still to come continues');
SELECT is((SELECT r->>'outcome' FROM result WHERE n = 5), 'draft_restarted', 'an abandoned draft with no picks restarts');
SELECT is((SELECT r->>'reason' FROM result WHERE n = 6), 'not_due', 'a season still running is left alone');
SELECT is((SELECT r->>'reason' FROM result WHERE n = 7), 'already_played', 'an active season is left to completion');

SELECT is((season_year, season_end, trade_deadline, draft_start_date, status::TEXT, custom_draft_order),
  (pg_temp.yr(), make_date(pg_temp.yr(), 12, 31), NULL::DATE, NULL::TIMESTAMPTZ, 'setup'::TEXT, TRUE),
  'the moved league has new dates and keeps the order its commissioner set') FROM leagues WHERE id = pg_temp.lg(1);
SELECT is((season_year, status::TEXT), (pg_temp.yr(), 'drafting'::TEXT), 'a continued draft is still drafting') FROM leagues WHERE id = pg_temp.lg(2);
SELECT is((SELECT count(*) FROM draft_picks WHERE league_id = pg_temp.lg(2)), 1::BIGINT, 'a continued draft keeps its picks');
SELECT is((season_year, status::TEXT, custom_draft_order), (pg_temp.yr(), 'setup'::TEXT, FALSE), 'a restarted draft is back in setup') FROM leagues WHERE id = pg_temp.lg(3);
SELECT is((SELECT count(*) FROM draft_picks WHERE league_id = pg_temp.lg(3)), 0::BIGINT, 'a restarted draft has no picks');
SELECT is((SELECT count(*) FROM teams t JOIN league_participants p ON p.id = t.participant_id WHERE p.league_id = pg_temp.lg(3)), 2::BIGINT, 'its teams stay');
SELECT is((season_year, season_end), (pg_temp.yr(), make_date(pg_temp.yr(), 12, 31)), 'an end date passed mid-year moves to 31 December') FROM leagues WHERE id = pg_temp.lg(10);

-- The restarted league drafts again like a new one.
SELECT set_config('request.jwt.claims', '{"sub":"8d000000-0000-4000-8000-000000000001","role":"authenticated"}', TRUE);
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT start_draft(pg_temp.lg(3))$$, 'the restarted draft can start');
-- Before the cron has run.
SELECT is((start_draft(pg_temp.lg(8))->'league'->>'season_year')::INTEGER, pg_temp.yr(), 'starting a draft after the season ended moves it first');
RESET ROLE;
SELECT is((SELECT count(*) FROM draft_notification_outbox WHERE league_id = pg_temp.lg(3) AND status = 'pending' AND kind = 'draft_started'),
  1::BIGINT, 'and its "draft is open" post is queued again');

SELECT is((season_year, season_end, status::TEXT), (pg_temp.yr(), make_date(pg_temp.yr(), 12, 31), 'active'::TEXT),
  'a draft that finishes after the season ended plays the new one') FROM activate_drafted_league(pg_temp.lg(9));
SET LOCAL ROLE service_role;
SELECT is(complete_league_season(pg_temp.lg(9), 'cron')->>'reason', 'not_due', 'so the next cron run does not complete it');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
