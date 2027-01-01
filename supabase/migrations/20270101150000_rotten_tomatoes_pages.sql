-- Rotten Tomatoes page for each movie, so movie details can link to it.
--
-- MDBList returns the page with the ratings we already fetch, so filling this
-- costs no extra requests (see _shared/rotten-tomatoes.ts). Its own table
-- rather than a column on movies: most movies people open are not in any
-- league, and film_corpus knows pages for those.

CREATE TABLE rotten_tomatoes_pages (
  tmdb_id    integer PRIMARY KEY,
  path       text CHECK (path ~ '^/m/[A-Za-z0-9_.%-]+$'),
  checked_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE rotten_tomatoes_pages IS
  'Rotten Tomatoes page path per TMDb id, as MDBList reports it. A NULL path means MDBList was asked and has none. Served by get-movie-details.';

-- Service role only: clients get the link from get-movie-details.
ALTER TABLE rotten_tomatoes_pages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON rotten_tomatoes_pages FROM PUBLIC, anon, authenticated;
GRANT ALL ON rotten_tomatoes_pages TO service_role;

-- Scored movies never asked about. Mostly movies in completed seasons, which
-- the nightly score run no longer looks up; update-scores works through these.
CREATE VIEW movies_missing_rotten_tomatoes_page WITH (security_invoker = true) AS
SELECT m.tmdb_id
FROM movies m
WHERE m.combined_score IS NOT NULL
  AND m.tmdb_id > 0
  AND NOT EXISTS (SELECT 1 FROM rotten_tomatoes_pages p WHERE p.tmdb_id = m.tmdb_id);

REVOKE ALL ON movies_missing_rotten_tomatoes_page FROM PUBLIC, anon, authenticated;
GRANT SELECT ON movies_missing_rotten_tomatoes_page TO service_role;
