-- ============================================================================
-- Movie Projections (Beta) -- project more than league movies
--
-- Projections used to cover only movies on a roster or an active wishlist, so
-- almost nothing on the draft board had one. ingest-film-corpus now also seeds
-- the most popular upcoming movies ('popular'), and get-movie-projections adds
-- a movie the first time a player opens it ('viewed'). Both sit at a new
-- priority tier, 75, between league movies and predecessors.
--
-- 'viewed' records only that someone opened the movie, never who.
-- ============================================================================

ALTER TABLE film_corpus DROP CONSTRAINT film_corpus_seed_source_check;
ALTER TABLE film_corpus
  ADD CONSTRAINT film_corpus_seed_source_check
  CHECK (seed_source IN ('discover', 'person', 'collection', 'league', 'wishlist', 'popular', 'viewed'));

COMMENT ON COLUMN film_corpus.seed_source IS 'How the row entered: discover (historical sweep), person (a credited person''s prior film), collection (a franchise entry), league (on a roster), wishlist (on an active player''s wishlist), popular (among the most popular upcoming movies), viewed (a player opened it; who is not recorded).';
COMMENT ON COLUMN film_corpus.priority IS 'Fetch order, higher first. 100 = on a roster or active wishlist, 75 = other projected movies (popular upcoming, or opened by a player), 50 = predecessor of either (never expanded), 0 = historical sweep. Rows at 75+ are expanded one level, have metadata refreshed weekly until release, and are projected daily.';

DROP INDEX idx_film_corpus_league;
CREATE INDEX idx_film_corpus_projected ON film_corpus (metadata_fetched_at) WHERE priority >= 75;
