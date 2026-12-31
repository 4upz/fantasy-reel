BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET search_path = public, extensions;
SELECT no_plan();
CREATE FUNCTION pg_temp.auto_id(n INTEGER) RETURNS UUID LANGUAGE sql IMMUTABLE AS $$
  SELECT ('83333333-3333-4333-8333-' || lpad(n::TEXT, 12, '0'))::UUID;
$$;
-- 1 is the commissioner, 2 and 3 are players, 4 is not in the league.
INSERT INTO auth.users(id, email) SELECT pg_temp.auto_id(n), 'auto-' || n || '@example.test' FROM generate_series(1, 4) n;
INSERT INTO leagues(id, name, owner_id, season_year, season_end, draft_slots, draft_counterpick_slots, custom_draft_order)
VALUES (pg_temp.auto_id(10), 'Auto league', pg_temp.auto_id(1), extract(YEAR FROM current_date)::INTEGER, current_date + 90, 1, 1, TRUE);
INSERT INTO league_participants(id, league_id, user_id, role, draft_order)
SELECT pg_temp.auto_id(10 + u), pg_temp.auto_id(10), pg_temp.auto_id(u), CASE WHEN u = 1 THEN 'owner' ELSE 'member' END, u FROM generate_series(1, 3) u;
INSERT INTO teams(id, participant_id, name) SELECT pg_temp.auto_id(100 + u), pg_temp.auto_id(10 + u), 'Team ' || u FROM generate_series(1, 3) u;
INSERT INTO movies(id, tmdb_id, title, release_date)
SELECT pg_temp.auto_id(n), 1987700000 + n, 'Auto movie ' || n, current_date + 30 FROM generate_series(201, 206) n;
CREATE FUNCTION pg_temp.notes(u INTEGER) RETURNS TEXT[] LANGUAGE sql AS $$
  SELECT coalesce(array_agg(title ORDER BY title), '{}') FROM public.notifications WHERE user_id = pg_temp.auto_id(u) AND league_id = pg_temp.auto_id(10);
$$;
GRANT EXECUTE ON FUNCTION pg_temp.auto_id(INTEGER) TO authenticated, service_role;

-- Ships off, and off means nobody can switch it on.
SELECT is((SELECT enabled FROM feature_flags WHERE key = 'auto_draft'), FALSE, 'the flag ships off');
SET LOCAL ROLE service_role;
SELECT throws_ok($$SELECT set_auto_draft(pg_temp.auto_id(10), pg_temp.auto_id(102), pg_temp.auto_id(2), TRUE, NULL)$$, 'PT409', NULL, 'cannot be turned on while the flag is off');
RESET ROLE;
UPDATE feature_flags SET enabled = TRUE, config = '{"series_ids": "typo"}' WHERE key = 'auto_draft';
SELECT is(private.auto_draft_available(pg_temp.auto_id(10)), FALSE, 'a malformed allowlist fails closed');
UPDATE feature_flags SET config = '{"series_ids": []}' WHERE key = 'auto_draft';
SELECT is(private.auto_draft_available(pg_temp.auto_id(10)), FALSE, 'a league outside the allowlist does not get it');
UPDATE feature_flags SET config = jsonb_build_object('series_ids', jsonb_build_array((SELECT series_id FROM leagues WHERE id = pg_temp.auto_id(10)))) WHERE key = 'auto_draft';
SELECT is(private.auto_draft_available(pg_temp.auto_id(10)), TRUE, 'an allowlisted league gets it');
UPDATE feature_flags SET config = '{}' WHERE key = 'auto_draft';

-- Who may change what.
SET LOCAL ROLE service_role;
SELECT throws_ok($$SELECT set_auto_draft(pg_temp.auto_id(10), pg_temp.auto_id(102), pg_temp.auto_id(3), TRUE, NULL)$$, 'PT403', NULL, 'a player cannot switch another player');
SELECT throws_ok($$SELECT set_auto_draft(pg_temp.auto_id(10), pg_temp.auto_id(102), pg_temp.auto_id(4), TRUE, NULL)$$, 'PT403', NULL, 'an outsider cannot switch anyone');
SELECT throws_ok($$SELECT set_auto_draft(pg_temp.auto_id(10), pg_temp.auto_id(102), pg_temp.auto_id(1), TRUE, 'popular')$$, 'PT403', NULL, 'the commissioner cannot choose a player''s mode');
SELECT throws_ok($$SELECT set_auto_draft(pg_temp.auto_id(10), pg_temp.auto_id(999), pg_temp.auto_id(1), TRUE, NULL)$$, 'PT404', NULL, 'an unknown team is refused');
SELECT is(set_auto_draft(pg_temp.auto_id(10), pg_temp.auto_id(102), pg_temp.auto_id(1), TRUE, NULL)->>'mode', 'wishlist', 'the commissioner turns it on; it starts on Wishlist');
SELECT is(set_auto_draft(pg_temp.auto_id(10), pg_temp.auto_id(102), pg_temp.auto_id(2), NULL, 'popular')->>'enabled', 'true', 'changing mode leaves the switch on');
SELECT is((SELECT set_by FROM team_auto_draft WHERE team_id = pg_temp.auto_id(102)), pg_temp.auto_id(1), 'changing mode keeps who turned it on');
SELECT lives_ok($$SELECT set_auto_draft(pg_temp.auto_id(10), pg_temp.auto_id(103), pg_temp.auto_id(3), TRUE, 'projected')$$, 'a player turns on their own');
RESET ROLE;
SELECT is(pg_temp.notes(2), ARRAY['Auto-draft is on for you'], 'the player is told when the commissioner turns it on');
SELECT is(pg_temp.notes(3), '{}'::TEXT[], 'turning on your own sends nothing');

-- What league-mates can read.
SELECT set_config('request.jwt.claim.sub', pg_temp.auto_id(3)::TEXT, true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*) FROM (SELECT team_id, enabled, set_by FROM team_auto_draft WHERE league_id = pg_temp.auto_id(10)) s), 2::BIGINT, 'members see who has it on');
SELECT throws_ok($$SELECT mode FROM team_auto_draft$$, '42501', NULL, 'mode is not readable');
SELECT throws_ok($$UPDATE team_auto_draft SET enabled = FALSE$$, '42501', NULL, 'no direct writes');
SELECT throws_ok($$SELECT set_auto_draft(pg_temp.auto_id(10), pg_temp.auto_id(103), pg_temp.auto_id(3), FALSE, NULL)$$, '42501', NULL, 'the switch function is service only');
SELECT throws_ok($$SELECT get_auto_draft_turn(pg_temp.auto_id(10))$$, '42501', NULL, 'the turn function is service only, since it returns the mode');
SELECT throws_ok($$SELECT commit_auto_draft_pick(pg_temp.auto_id(10), pg_temp.auto_id(103), pg_temp.auto_id(201), 1, 'draft', gen_random_uuid())$$, '42501', NULL, 'committing a bot pick is service only');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', pg_temp.auto_id(4)::TEXT, true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(team_id) FROM team_auto_draft WHERE league_id = pg_temp.auto_id(10)), 0::BIGINT, 'outsiders see nothing');
RESET ROLE;

-- The draft: 1 picks for themself, then the bot plays 2 and 3.
SELECT set_config('request.jwt.claim.sub', pg_temp.auto_id(1)::TEXT, true);
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT start_draft(pg_temp.auto_id(10))$$, 'the draft starts');
RESET ROLE;
SET LOCAL ROLE service_role;
SELECT is_empty($$SELECT * FROM get_auto_draft_turn(pg_temp.auto_id(10))$$, 'no bot turn while someone picks for themself');
SELECT throws_ok($$SELECT commit_auto_draft_pick(pg_temp.auto_id(10), pg_temp.auto_id(101), pg_temp.auto_id(201), 1, 'draft', gen_random_uuid())$$, 'PT409', 'Auto-draft is off for this team', 'the bot cannot pick for a team with it off');
SELECT is(commit_draft_pick(pg_temp.auto_id(10), pg_temp.auto_id(1), pg_temp.auto_id(201), 1, gen_random_uuid())->'pick'->>'auto_drafted', 'false', 'a manual pick is not marked');
SELECT results_eq($$SELECT phase, team_id, mode, expected_pick, wait_ms BETWEEN 1 AND 5000 FROM get_auto_draft_turn(pg_temp.auto_id(10))$$,
  $$VALUES ('draft', pg_temp.auto_id(102), 'popular', 2, TRUE)$$, 'the bot turn names the team, mode and slot, after a short pause');
SELECT results_eq($$SELECT league_id FROM get_auto_draft_leagues() WHERE league_id = pg_temp.auto_id(10)$$, $$VALUES (pg_temp.auto_id(10))$$, 'the worker finds the league');
RESET ROLE;
SELECT is('You''re on the clock' = ANY(pg_temp.notes(2)), FALSE, 'a player on auto-draft is not told they are on the clock');

-- The kill switch.
UPDATE feature_flags SET enabled = FALSE WHERE key = 'auto_draft';
SET LOCAL ROLE service_role;
SELECT is_empty($$SELECT * FROM get_auto_draft_turn(pg_temp.auto_id(10))$$, 'no bot turn while the flag is off');
SELECT throws_ok($$SELECT commit_auto_draft_pick(pg_temp.auto_id(10), pg_temp.auto_id(102), pg_temp.auto_id(202), 2, 'draft', gen_random_uuid())$$, 'PT409', NULL, 'turning the flag off stops a pick in progress');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(team_id) FROM team_auto_draft WHERE league_id = pg_temp.auto_id(10)), 0::BIGINT, 'switches vanish from the app while the flag is off');
RESET ROLE;
UPDATE feature_flags SET enabled = TRUE WHERE key = 'auto_draft';
SELECT is(pg_temp.notes(2), ARRAY['Auto-draft is back on for you', 'Auto-draft is on for you', 'Auto-draft is paused'], 'the player hears that the bot stopped and that it is back');
SELECT is(pg_temp.notes(1), ARRAY['You''re on the clock'], 'someone who picks for themself hears nothing about the flag');
UPDATE feature_flags SET description = description WHERE key = 'auto_draft';
SELECT is(cardinality(pg_temp.notes(2)), 3, 'other edits to the flag say nothing');

SET LOCAL ROLE service_role;
SELECT lives_ok($$SELECT commit_auto_draft_pick(pg_temp.auto_id(10), pg_temp.auto_id(102), pg_temp.auto_id(202), 2, 'draft', gen_random_uuid())$$, 'the bot picks');
SELECT is((SELECT auto_drafted FROM draft_picks WHERE league_id = pg_temp.auto_id(10) AND movie_id = pg_temp.auto_id(202)), TRUE, 'the bot pick is marked');
SELECT throws_ok($$SELECT commit_auto_draft_pick(pg_temp.auto_id(10), pg_temp.auto_id(103), pg_temp.auto_id(202), 3, 'draft', gen_random_uuid())$$, 'PT409', 'This movie has already been drafted', 'the usual draft rules still apply');
SELECT is(report_auto_draft_stuck(pg_temp.auto_id(10), pg_temp.auto_id(103), 'draft:3'), TRUE, 'people hear when the bot is stuck');
SELECT is(report_auto_draft_stuck(pg_temp.auto_id(10), pg_temp.auto_id(103), 'draft:3'), FALSE, 'only once for the same turn');
-- Off in the middle of their own turn: they are told it is theirs.
SELECT lives_ok($$SELECT set_auto_draft(pg_temp.auto_id(10), pg_temp.auto_id(103), pg_temp.auto_id(1), FALSE, NULL)$$, 'the commissioner turns it off mid-turn');
RESET ROLE;
SELECT is(pg_temp.notes(3), ARRAY['Auto-draft is back on for you', 'Auto-draft is paused', 'Auto-draft needs you', 'You''re on the clock'], 'the player heard it was stuck, and the player is told they are on the clock');
SELECT is('Auto-draft needs you' = ANY(pg_temp.notes(1)), TRUE, 'the stuck note went to the commissioner too');
SET LOCAL ROLE service_role;
SELECT lives_ok($$SELECT commit_draft_pick(pg_temp.auto_id(10), pg_temp.auto_id(3), pg_temp.auto_id(203), 3, gen_random_uuid())$$, 'they pick for themself');

-- Counterpicks run in reverse: 3, then the bot for 2.
SELECT lives_ok($$SELECT transition_draft_phase(pg_temp.auto_id(10), pg_temp.auto_id(1), 'start_counterpicks')$$, 'the counterpick round starts');
SELECT lives_ok($$SELECT commit_counterpick(pg_temp.auto_id(10), pg_temp.auto_id(3), pg_temp.auto_id(201), 1, gen_random_uuid())$$, '3 counterpicks');
SELECT results_eq($$SELECT phase, team_id, expected_pick FROM get_auto_draft_turn(pg_temp.auto_id(10))$$, $$VALUES ('counterpick', pg_temp.auto_id(102), 2)$$, 'the bot is up in the counterpick round');
SELECT lives_ok($$SELECT commit_auto_draft_pick(pg_temp.auto_id(10), pg_temp.auto_id(102), pg_temp.auto_id(203), 2, 'counterpick', gen_random_uuid())$$, 'the bot counterpicks');
SELECT results_eq($$SELECT movie_id, auto_drafted FROM counterpicks WHERE league_id = pg_temp.auto_id(10) ORDER BY pick_order$$,
  $$VALUES (pg_temp.auto_id(201), FALSE), (pg_temp.auto_id(203), TRUE)$$, 'only the bot counterpick is marked');
SELECT lives_ok($$SELECT commit_counterpick(pg_temp.auto_id(10), pg_temp.auto_id(1), pg_temp.auto_id(202), 3, gen_random_uuid())$$, 'the round finishes');
SELECT throws_ok($$SELECT set_auto_draft(pg_temp.auto_id(10), pg_temp.auto_id(103), pg_temp.auto_id(3), TRUE, NULL)$$, 'PT409', 'The draft is over', 'it cannot be turned on after the draft');
RESET ROLE;

-- Wishlist ranking.
INSERT INTO wishlisted_movies(user_id, tmdb_id, title) SELECT pg_temp.auto_id(2), n, 'Wish ' || n FROM generate_series(1, 4) n;
UPDATE profiles SET wishlist_public = TRUE WHERE user_id = pg_temp.auto_id(2);
SELECT set_config('request.jwt.claim.sub', pg_temp.auto_id(2)::TEXT, true);
SET LOCAL ROLE authenticated;
SELECT lives_ok($$SELECT set_wishlist_ranking(ARRAY[3, 1, 3, 99])$$, 'a ranking saves, ignoring repeats and movies not on the wishlist');
SELECT results_eq($$SELECT tmdb_id, position FROM wishlist_ranks ORDER BY position$$, $$VALUES (3, 1), (1, 2)$$, 'in the order given');
SELECT lives_ok($$SELECT set_wishlist_ranking(ARRAY[2, 3])$$, 'saving again replaces it');
SELECT results_eq($$SELECT tmdb_id FROM wishlist_ranks ORDER BY position$$, $$VALUES (2), (3)$$, 'whole');
SELECT throws_ok($$INSERT INTO wishlist_ranks VALUES (pg_temp.auto_id(2), 4, 1)$$, '42501', NULL, 'no direct writes to the ranking');
DELETE FROM wishlisted_movies WHERE tmdb_id = 2 AND user_id = pg_temp.auto_id(2);
SELECT results_eq($$SELECT tmdb_id FROM wishlist_ranks$$, $$VALUES (3)$$, 'removing a movie from the wishlist unranks it');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', pg_temp.auto_id(3)::TEXT, true);
SET LOCAL ROLE authenticated;
SELECT is_empty($$SELECT * FROM wishlist_ranks$$, 'a shared wishlist never shares its ranking');
RESET ROLE;
DELETE FROM auth.users WHERE id = pg_temp.auto_id(2);
SELECT is_empty($$SELECT * FROM wishlist_ranks WHERE user_id = pg_temp.auto_id(2)$$, 'deleting the account deletes the ranking');

SELECT * FROM finish();
ROLLBACK;
