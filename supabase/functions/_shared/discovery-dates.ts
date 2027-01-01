import { mapConcurrent } from './concurrency.ts'
import type { Logger } from './logger.ts'
import { getMovieDetails } from './movie-details.ts'
import { utcDate } from './utils.ts'

/**
 * Details lookups in flight per page of results. Concurrent page loads
 * (scroll, the daily key rollover) must stay clear of TMDb's rate limit: a 429
 * keeps a movie's listed date for as long as the page is cached.
 */
const LOOKUP_CONCURRENCY = 5

interface ListedMovie {
  id: number
  release_date: string | null
  original_language?: string
}

/**
 * TMDb list endpoints know nothing about a movie's home country, so swap in
 * the date a draft or bid would store (the shared, cached details lookup).
 * The list then shows that date and the eligibility cutoff judges it. A failed
 * lookup keeps the listed date rather than failing the page.
 */
export function withStoredReleaseDates<T extends ListedMovie>(
  movies: T[],
  needsLookup: (movie: T) => boolean,
  log: Logger,
): Promise<T[]> {
  return mapConcurrent(movies, LOOKUP_CONCURRENCY, async (movie) => {
    if (!needsLookup(movie)) return movie
    try {
      const { release_date } = await getMovieDetails(movie.id, log)
      return { ...movie, release_date }
    } catch {
      return movie
    }
  })
}

/**
 * For lists requested with `region=US`, whose dates are already right for US
 * movies: only an upcoming movie in another language is worth a lookup. List
 * results carry no origin country, so an English-language international movie
 * keeps its US date here; drafting and bidding still judge its home date.
 */
export function mayReleaseAtHomeFirst(movie: ListedMovie): boolean {
  return !!movie.original_language && movie.original_language !== 'en' &&
    !!movie.release_date && movie.release_date >= utcDate()
}
