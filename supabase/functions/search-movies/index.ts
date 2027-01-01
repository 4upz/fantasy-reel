import { jsonResponse, errorResponse, handleCorsPreflightRequest, isUpcomingMovie, internalErrorResponse, authenticateCaller } from '../_shared/utils.ts'
import { throttleUser } from '../_shared/rate-limit.ts'
import { discoveryPage } from '../_shared/movie-discovery.ts'
import { createLogger } from '../_shared/logger.ts'
import { cacheKeyForUrl, cachedTmdbFetch } from '../_shared/tmdb-cache.ts'
import { mayReleaseAtHomeFirst, withStoredReleaseDates } from '../_shared/discovery-dates.ts'
import { TMDbApiError, tmdbErrorResponse, tmdbGetJson } from '../_shared/tmdb.ts'

const log = createLogger('search-movies')

/**
 * Search results are identical for every user and TMDb's catalog barely moves
 * within an hour, while the draft board's debounced typeahead sends the same
 * prefixes over and over -- so an hour of caching removes most of the calls
 * without anyone seeing a stale result set.
 */
const SEARCH_TTL_SECONDS = 60 * 60

/**
 * Room for any title someone would type (a longer one is found by its first
 * words). Every distinct query is a cache miss -- a TMDb call plus a 90-day
 * tmdb_cache row -- so unbounded strings only serve cache-busting.
 */
const MAX_QUERY_LENGTH = 100

interface SearchMoviesRequest {
  query: string
  page?: number
  year?: number
  upcoming_only?: boolean
  /**
   * The season the results are being searched for, when the caller has one.
   * Search runs before any league context on the draft board, so this is
   * optional; without it the filter falls back to the current calendar year,
   * which is what it always used.
   */
  season_year?: number
}

interface TMDbMovie {
  id: number
  title: string
  overview: string | null
  release_date: string | null
  poster_path: string | null
  vote_average: number
  vote_count: number
  popularity: number
  genre_ids: number[]
  original_language?: string
  adult?: boolean
}

interface TMDbSearchResponse {
  page: number
  results: TMDbMovie[]
  total_pages: number
  total_results: number
}

interface SearchResult {
  tmdb_id: number
  title: string
  overview: string | null
  release_date: string | null
  poster_url: string | null
  vote_average: number
  popularity: number
  genre_ids: number[]
}

interface SearchPage {
  page: number
  total_pages: number
  total_results: number
  results: SearchResult[]
}

/**
 * Filters search results to only include movies still acquirable in `seasonYear`.
 * Only used when upcoming_only=true is explicitly passed.
 *
 * Applied *after* the cache, never before it: the already-released half of the
 * cutoff is relative to today and the season half varies per caller, so a
 * cached filtered page would silently keep another league's answer. Caching
 * the unfiltered page also lets both upcoming_only variants share one entry.
 */
function filterUpcomingMovies(results: SearchResult[], seasonYear: number): SearchResult[] {
  return results.filter((movie) => isUpcomingMovie(movie.release_date, seasonYear).valid)
}

async function fetchSearchPage(url: string, tmdbToken: string): Promise<SearchPage> {
  const tmdbData = await tmdbGetJson<TMDbSearchResponse>(url, tmdbToken)
  const movies = await withStoredReleaseDates(tmdbData.results, mayReleaseAtHomeFirst, log)

  return {
    page: tmdbData.page,
    total_pages: tmdbData.total_pages,
    total_results: tmdbData.total_results,
    results: movies
      .filter((movie) => !movie.adult)
      .map((movie) => ({
        tmdb_id: movie.id,
        title: movie.title,
        overview: movie.overview,
        release_date: movie.release_date,
        poster_url: movie.poster_path
          ? `https://image.tmdb.org/t/p/w500${movie.poster_path}`
          : null,
        vote_average: movie.vote_average,
        popularity: movie.popularity,
        genre_ids: movie.genre_ids,
      })),
  }
}

Deno.serve(async (req) => {
  const corsResponse = handleCorsPreflightRequest(req)
  if (corsResponse) return corsResponse

  try {
    // Any signed-in user, or the service role (the Discord bot) -- see
    // authenticateCaller for why that is the whole check here.
    const caller = await authenticateCaller(req)
    if (caller instanceof Response) return caller

    const tmdbToken = Deno.env.get('TMDB_API_KEY')
    if (!tmdbToken) {
      log.error('TMDB_API_KEY not configured')
      return errorResponse('Search service not configured', 503)
    }

    let params: SearchMoviesRequest
    try {
      params = await req.json()
    } catch {
      return errorResponse('Invalid JSON body', 400)
    }

    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      return errorResponse('Invalid request body', 400)
    }
    const { query, page = 1, year, upcoming_only = false, season_year } = params

    if (typeof query !== 'string' || query.trim().length === 0) {
      return errorResponse('Query is required', 400)
    }
    if (query.trim().length > MAX_QUERY_LENGTH) {
      return errorResponse(`Query must be at most ${MAX_QUERY_LENGTH} characters`, 400)
    }

    if (!Number.isInteger(page) || page < 1 || page > 500) {
      return errorResponse('Page must be between 1 and 500', 400)
    }

    const throttled = await throttleUser('movie_search', caller.userId, log)
    if (throttled) return throttled

    const tmdbUrl = new URL('https://api.themoviedb.org/3/search/movie')
    tmdbUrl.searchParams.set('query', query.trim())
    tmdbUrl.searchParams.set('page', page.toString())
    tmdbUrl.searchParams.set('include_adult', 'false')
    tmdbUrl.searchParams.set('language', 'en-US')
    // Not a filter: it makes each result's release_date the US date (TMDb's
    // worldwide primary date when there is none), matching what a draft or
    // bid stores for a US movie, so the upcoming-only cutoff judges the same
    // date; mayReleaseAtHomeFirst covers international ones.
    tmdbUrl.searchParams.set('region', 'US')

    if (year) {
      tmdbUrl.searchParams.set('year', year.toString())
    }

    // The key is derived from the request URL, so every param that reaches
    // TMDb is in it by construction. Case and surrounding whitespace never
    // change what TMDb returns, so the query is overridden with a normalized
    // form -- collapsing "Dune", "dune " and " DUNE" onto one entry. Only the
    // key is normalized; TMDb still gets the raw query.
    const cacheKey = cacheKeyForUrl('search', tmdbUrl, { query: query.trim().toLowerCase() })

    const payload = await cachedTmdbFetch<SearchPage>(
      cacheKey,
      SEARCH_TTL_SECONDS,
      () => fetchSearchPage(tmdbUrl.toString(), tmdbToken),
      log
    )

    // Filter to only include upcoming movies if requested (default for draft contexts)
    const results = upcoming_only
      ? filterUpcomingMovies(payload.results, season_year ?? new Date().getUTCFullYear())
      : payload.results

    return jsonResponse(discoveryPage(payload, results))
  } catch (error) {
    // Only reached when the cache had nothing to fall back on -- a hit or an
    // expired entry answers a rate-limited or failing TMDb before this.
    if (error instanceof TMDbApiError) {
      return tmdbErrorResponse(error, log, 'Failed to search movies')
    }
    return internalErrorResponse(error, log)
  }
})
