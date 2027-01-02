/**
 * Rotten Tomatoes pages: where a movie's details can link to.
 *
 * MDBList sends the page path with the ratings, so every ratings lookup
 * (update-scores, ingest-film-corpus) keeps it in `rotten_tomatoes_pages`, and
 * get-movie-details and Discord score posts serve it. A movie with no known
 * page gets null: clients link to a Rotten Tomatoes search for its title
 * instead, and a score post leaves the link out.
 */
import { createLogger, serializeError } from './logger.ts'
import { fetchMDBListRatings, MDBLIST_NOT_FOUND } from './scoring.ts'

const log = createLogger('shared/rotten-tomatoes')

/** Structural client slice so this module needs no esm.sh type import. */
export interface PagesClient {
  // deno-lint-ignore no-explicit-any
  from(table: string): any
}

/** Known pages by TMDb id. Never throws: a link is not worth failing details or a score post for. */
export async function rottenTomatoesUrls(client: PagesClient, tmdbIds: number[]): Promise<Map<number, string>> {
  const urls = new Map<number, string>()
  if (tmdbIds.length === 0) return urls
  try {
    const { data, error } = await client.from('rotten_tomatoes_pages').select('tmdb_id, path').in('tmdb_id', tmdbIds)
    if (error) throw error
    for (const { tmdb_id, path } of (data ?? []) as Array<{ tmdb_id: number; path: string | null }>) {
      if (path) urls.set(tmdb_id, `https://www.rottentomatoes.com${path}`)
    }
  } catch (err) {
    log.warn('Failed to read Rotten Tomatoes pages', { error: serializeError(err) })
  }
  return urls
}

/** The page for `tmdbId`, or null when unknown. Never throws. */
export async function rottenTomatoesUrl(client: PagesClient, tmdbId: number): Promise<string | null> {
  return (await rottenTomatoesUrls(client, [tmdbId])).get(tmdbId) ?? null
}

/**
 * Records what MDBList said about a movie's page. A null path only marks the
 * movie as checked: it never erases a page already known. Never throws.
 */
export async function saveRottenTomatoesPage(client: PagesClient, tmdbId: number, path: string | null): Promise<void> {
  try {
    const { error } = await client.from('rotten_tomatoes_pages').upsert(
      { tmdb_id: tmdbId, path, checked_at: new Date().toISOString() },
      { onConflict: 'tmdb_id', ignoreDuplicates: path === null }
    )
    if (error) throw error
  } catch (err) {
    log.warn('Failed to save Rotten Tomatoes page', { tmdb_id: tmdbId, error: serializeError(err) })
  }
}

/** Lookups per score run. The backlog is only movies scored before pages were kept. */
const BACKFILL_LIMIT = 15
/** The cron proxy gives up at 55s and one lookup can spend 30s retrying, so none starts after this. */
const BACKFILL_MAX_ELAPSED_MS = 20_000

export interface PageBackfill {
  checked: number
  found: number
}

/**
 * Looks up pages for scored movies the nightly run no longer visits. Runs
 * inside update-scores, whose MDBList calls are unreserved by design. Stops at
 * the first failed lookup; whatever is left waits for the next run.
 */
export async function backfillRottenTomatoesPages(
  client: PagesClient,
  apiKey: string,
  runStartedAt: number
): Promise<PageBackfill> {
  const result: PageBackfill = { checked: 0, found: 0 }
  if (!apiKey) return result
  try {
    const { data, error } = await client
      .from('movies_missing_rotten_tomatoes_page').select('tmdb_id').limit(BACKFILL_LIMIT)
    if (error) throw error

    for (const { tmdb_id } of (data ?? []) as Array<{ tmdb_id: number }>) {
      if (Date.now() - runStartedAt > BACKFILL_MAX_ELAPSED_MS) break
      const { rt_path = null, error: fetchError } = await fetchMDBListRatings(tmdb_id, apiKey)
      if (fetchError && fetchError !== MDBLIST_NOT_FOUND) break
      await saveRottenTomatoesPage(client, tmdb_id, rt_path)
      result.checked++
      if (rt_path) result.found++
    }
  } catch (err) {
    log.warn('Rotten Tomatoes page backfill failed', { error: serializeError(err) })
  }
  return result
}
