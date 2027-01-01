export type ReleaseWindow = 'next30' | 'quarter' | 'year' | 'all'

export function releaseDateRange(window: ReleaseWindow, now = new Date()) {
  const gte = now.toISOString().slice(0, 10)
  const end = new Date(now)
  if (window === 'next30' || window === 'quarter') {
    end.setUTCDate(end.getUTCDate() + (window === 'next30' ? 30 : 90))
  } else {
    end.setUTCFullYear(end.getUTCFullYear() + (window === 'all' ? 2 : 0), 11, 31)
  }
  return { gte, lte: end.toISOString().slice(0, 10) }
}

/**
 * TMDb's upcoming US theatrical releases, most popular first: the draft
 * board's default view, and the pool ingest-film-corpus projects, so the
 * movies players see first are the ones with a projection.
 *
 * No certification filter. `certification.lte=R` is not "R or milder" on
 * TMDb -- it is an inner join onto the certification table, so anything
 * without a US rating yet is dropped entirely. Ratings are assigned close
 * to release, so that excluded almost every upcoming movie: on the default
 * year window this filter cut discover from 2859 results to 210, and a
 * dropped movie a team wanted to re-bid on (The Cat in the Hat, Nov 2026)
 * was unreachable on all 11 remaining pages while sitting on page 2
 * without it. Adult content is already excluded by include_adult=false.
 */
export function upcomingDiscoverUrl({ gte, lte }: { gte: string; lte: string }, page: number): URL {
  const url = new URL('https://api.themoviedb.org/3/discover/movie')
  url.searchParams.set('language', 'en-US')
  // Makes each result's release_date the US date, which drafts and bids
  // store for a US movie; mayReleaseAtHomeFirst covers international ones.
  url.searchParams.set('region', 'US')
  url.searchParams.set('include_adult', 'false')
  url.searchParams.set('include_video', 'false')
  url.searchParams.set('page', page.toString())
  url.searchParams.set('primary_release_date.gte', gte)
  url.searchParams.set('primary_release_date.lte', lte)
  url.searchParams.set('with_release_type', '2|3') // Theatrical releases
  url.searchParams.set('sort_by', 'popularity.desc')
  return url
}

/** Pages keep their upstream identity, even when every result is filtered out.
 * Totals describe upstream matches; they are not an eligible/available count. */
export function discoveryPage<T>(
  source: { page: number; total_pages: number; total_results: number },
  results: T[],
  pageLimit = 500,
) {
  const totalPages = Math.min(source.total_pages, pageLimit)
  return {
    page: source.page,
    total_pages: totalPages,
    total_results: source.total_results,
    total_results_scope: 'upstream' as const,
    has_more: source.page < totalPages,
    results,
  }
}
