/**
 * Projects a movie the first time someone opens it, for the long tail the
 * nightly pool does not cover.
 *
 * The movie joins the corpus at PROJECTED_PRIORITY, so from then on the
 * crons treat it like any other projected movie: its people's earlier films
 * are looked up and the daily refresh sharpens it. Spends TMDb only; MDBList
 * quota belongs to ingestion, so until then the projection rests on whatever
 * track records the corpus already holds (`partial`).
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { PROJECTED_PRIORITY, insertStubs, promote, storeMetadata } from './film-corpus-store.ts'
import { createLogger, serializeError } from './logger.ts'
import { asCorpusClient, FILM_COLUMNS, type HistoryCache, loadCorpusFor, loadScoredFilms, newHistoryCache, normalizeFilm } from './projection-corpus.ts'
import { buildCorpusIndex, effectiveUsDate } from './projection-features.ts'
import type { MovieProjectionRow } from './projection-model.ts'
import { activeModel, asProjectionClient, projectFilms } from './projection-run.ts'
import type { CorpusFilm } from './projection-types.ts'
import { fetchMovieMetadata } from './tmdb-corpus.ts'
import { hasReleased } from './utils.ts'

const log = createLogger('projection-on-demand')

/** Shared by every request this isolate serves. */
const sharedCache = newHistoryCache()

export interface OnDemandOptions {
  tmdbToken: string
  /** ISO timestamp; injected so tests are deterministic. */
  now?: string
  cache?: HistoryCache
}

/** The film's corpus row with metadata, adding it if new. Null when there is nothing to project. */
async function corpusFilm(client: SupabaseClient, tmdbId: number, tmdbToken: string, now: string): Promise<CorpusFilm | null> {
  const today = now.slice(0, 10)
  const read = async () => {
    const { data, error } = await client
      .from('film_corpus')
      .select([...FILM_COLUMNS, 'metadata_fetched_at'].join(','))
      .eq('tmdb_id', tmdbId)
      .maybeSingle()
    if (error) throw error
    return data as unknown as Record<string, unknown> | null
  }

  let row = await read()
  if (!row?.metadata_fetched_at) {
    const meta = await fetchMovieMetadata(tmdbId, tmdbToken)
    if (!meta || hasReleased(effectiveUsDate(meta), today)) return null
    await insertStubs(client, [{
      tmdb_id: tmdbId, title: meta.title, release_date: meta.release_date, vote_count: meta.vote_count,
      seed_source: 'viewed', priority: PROJECTED_PRIORITY,
    }])
    await storeMetadata(client, meta, now)
    row = await read()
    if (!row) return null
  }
  const film = normalizeFilm(row)
  if (film.rt_settled_at != null || hasReleased(effectiveUsDate(film), today)) return null
  await promote(client, [tmdbId], PROJECTED_PRIORITY)
  return film
}

/**
 * Projects one movie and caches the result. Null when it has released, TMDb
 * does not know it, or there is no usable model. An existing cached row is
 * left alone, so a frozen projection can never be rewritten from here.
 */
export async function projectOnDemand(
  client: SupabaseClient,
  tmdbId: number,
  options: OnDemandOptions,
): Promise<MovieProjectionRow | null> {
  const now = options.now ?? new Date().toISOString()
  const projectionClient = asProjectionClient(client)
  const corpusClient = asCorpusClient(client)
  const cache = options.cache ?? sharedCache
  // Without a model, looking the movie up would be work for nothing.
  const active = await activeModel(projectionClient)
  if (!active) return null

  // The history needs nothing from the movie, so it loads alongside.
  const [film] = await Promise.all([
    corpusFilm(client, tmdbId, options.tmdbToken, now),
    loadScoredFilms(corpusClient, cache, Date.parse(now)),
  ])
  if (!film) return null

  const { films, credits } = await loadCorpusFor(corpusClient, [film], cache, Date.parse(now))
  const { rows, errors } = await projectFilms(
    projectionClient, active.model, active.version, buildCorpusIndex(films, credits), [film], now,
  )
  if (errors.length > 0) log.warn('On-view projection failed', { tmdb_id: tmdbId, error: errors[0].error })
  const row = rows[0]
  if (!row) return null

  const { error } = await client.from('movie_projections').upsert([row], { onConflict: 'tmdb_id', ignoreDuplicates: true })
  // Still worth showing: the next view or the daily refresh stores it.
  if (error) log.warn('On-view projection not cached', { tmdb_id: tmdbId, error: serializeError(error) })
  return row
}
