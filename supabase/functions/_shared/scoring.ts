/**
 * Shared scoring utilities for movie score processing.
 *
 * Used by: update-scores, get-franchise-history, ingest-film-corpus
 */

import { fetchWithRetry } from './http.ts'
import { createLogger, serializeError } from './logger.ts'

const log = createLogger('shared/scoring')

// --- Types ---

export interface MDBListRating {
  source: string
  value: number
  score: number
  votes: number
  /** The title's page on the source: a path for Rotten Tomatoes ("/m/jaws"), an id or null elsewhere. */
  url?: string | number | null
}

export interface MDBListResponse {
  title: string
  ratings: MDBListRating[]
  budget?: number | null
  certification?: string | null
  production_companies?: Array<{ id: number; name: string }>
}

/** Film facts MDBList returns with the ratings; stored on film_corpus by ingestion. */
export interface MDBListDetails {
  budget: number | null
  certification: string | null
  company_ids: number[]
  rt_critic_votes: number | null
}

export interface TMDbExternalIds {
  imdb_id?: string
}

export interface NormalizedRating {
  source: string | null
  score: number | null
  raw: string
}

export interface MovieRecord {
  id: string
  tmdb_id: number
  imdb_id: string | null
  title: string
  release_date: string | null
}

// --- MDBList source mapping ---

/** Maps MDBList source names to our DB source names */
export const MDBLIST_SOURCE_MAP: Record<string, string> = {
  imdb: 'imdb',
  tomatoes: 'rotten_tomatoes',
  metacritic: 'metacritic',
}

/** Formats MDBList `value` to a human-readable raw_score string matching existing DB convention */
const RAW_SCORE_FORMATTERS: Record<string, (value: number) => string> = {
  imdb: (v) => `${v}/10`,
  tomatoes: (v) => `${v}%`,
  metacritic: (v) => `${v}/100`,
}

// --- MDBList API ---

/**
 * MDBList answered definitively that it has no entry for this TMDb ID.
 * Callers use this to tell a permanent miss apart from a transient failure
 * (network error, rate limit) that should retry sooner.
 */
export const MDBLIST_NOT_FOUND = 'Movie not found on MDBList'

/**
 * Fetch ratings from MDBList for a movie identified by TMDb ID.
 * Returns normalized ratings for our 3 professional sources (IMDb, RT, Metacritic).
 * Filters out sources with null/undefined scores or zero votes.
 */
export async function fetchMDBListRatings(
  tmdbId: number,
  apiKey: string
): Promise<{
  ratings: NormalizedRating[]
  details?: MDBListDetails
  /** Path of the Rotten Tomatoes page, which MDBList can know before there is a score. */
  rt_path?: string | null
  status?: number
  error?: string
}> {
  if (!apiKey) {
    return { ratings: [], error: 'MDBList API key not configured' }
  }

  try {
    const res = await fetchWithRetry(
      `https://api.mdblist.com/tmdb/movie/${tmdbId}?apikey=${apiKey}`,
      undefined,
      { timeoutMs: 10_000 }
    )

    if (!res.ok) {
      const status = res.status
      if (status === 401) return { ratings: [], status, error: 'MDBList API authentication failed' }
      if (status === 404) return { ratings: [], status, error: MDBLIST_NOT_FOUND }
      if (status === 429) return { ratings: [], status, error: 'MDBList API rate limit exceeded' }
      return { ratings: [], status, error: `MDBList API error: ${status}` }
    }

    const data: MDBListResponse = await res.json()
    const details = toDetails(data)

    if (!data.ratings || !Array.isArray(data.ratings)) {
      return { ratings: [], details }
    }

    const ratings: NormalizedRating[] = []
    for (const r of data.ratings) {
      const dbSource = MDBLIST_SOURCE_MAP[r.source]
      if (!dbSource) continue
      if (r.score == null) continue
      if (!r.votes) continue

      const formatter = RAW_SCORE_FORMATTERS[r.source]
      ratings.push({
        source: dbSource,
        score: r.score,
        raw: formatter ? formatter(r.value) : `${r.value}`,
      })
    }

    return { ratings, details, rt_path: toRottenTomatoesPath(data.ratings) }
  } catch (err) {
    log.warn('Failed to fetch ratings from MDBList', { tmdb_id: tmdbId, error: serializeError(err) })
    return { ratings: [], error: 'Failed to fetch ratings from MDBList' }
  }
}

/**
 * The `/m/<slug>` path from the critic or audience entry. Anything else is
 * dropped, so a link built from it can only open a Rotten Tomatoes movie page.
 */
function toRottenTomatoesPath(ratings: MDBListRating[]): string | null {
  for (const source of ['tomatoes', 'popcorn']) {
    const url = ratings.find((r) => r.source === source)?.url
    if (typeof url !== 'string') continue
    const match = /^(?:https?:\/\/(?:www\.)?rottentomatoes\.com)?\/?(m\/[\w.%-]+)\/?$/.exec(url.trim())
    if (match) return `/${match[1]}`
  }
  return null
}

function toDetails(data: MDBListResponse): MDBListDetails {
  const tomatoes = Array.isArray(data.ratings) ? data.ratings.find((r) => r.source === 'tomatoes') : undefined
  return {
    budget: typeof data.budget === 'number' && data.budget > 0 ? data.budget : null,
    certification: data.certification || null,
    company_ids: (data.production_companies ?? []).map((c) => c.id).filter((id) => typeof id === 'number'),
    rt_critic_votes: tomatoes?.votes || null,
  }
}

// --- TMDb helpers ---

/**
 * Fetch the IMDB ID for a movie from TMDb's external_ids endpoint.
 * Returns null if the fetch fails or no IMDB ID is available.
 */
export async function fetchImdbId(
  tmdbId: number,
  tmdbApiKey: string
): Promise<string | null> {
  try {
    const res = await fetchWithRetry(
      `https://api.themoviedb.org/3/movie/${tmdbId}/external_ids`,
      {
        headers: {
          Authorization: `Bearer ${tmdbApiKey}`,
          'Content-Type': 'application/json',
        },
      },
      { timeoutMs: 10_000 }
    )
    if (!res.ok) return null
    const data: TMDbExternalIds = await res.json()
    return data.imdb_id || null
  } catch (err) {
    log.warn('Failed to fetch IMDb ID from TMDb', { tmdb_id: tmdbId, error: serializeError(err) })
    return null
  }
}
