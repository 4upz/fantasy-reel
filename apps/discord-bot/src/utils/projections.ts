import { getMovieProjections, type MovieProjection } from './functions-client.js'

/**
 * Projected scores (Beta) in the bot: the same one-number reading as the web
 * chip (apps/frontend/utils/projections.ts), in the Tomatometer unit of the
 * real score that replaces it on release day.
 *
 * Projections reach the bot only through `get-movie-projections`, which
 * applies the `projections_display` gate for the linked league's series. Any
 * other league gets `{ enabled: false }`, and every command then reads
 * exactly as it did before projections existed.
 */

/** A middle-50% range wider than this is no help as a range; show the point estimate instead. */
export const MAX_RANGE_WIDTH = 15

/** Footer text for any embed that shows a projection. */
export const PROJECTION_FOOTNOTE = 'Projections are a Beta estimate and never count toward your total.'

/**
 * "Proj. 68–79%", "Proj. 74% · Low confidence", "Early RT 88% (24 reviews)" or
 * "Proj. not enough history yet". Early reviews win, as on the web: a real, if
 * young, Tomatometer says more than any model.
 */
export function formatProjection(projection: MovieProjection): string {
  if (projection.early_rt) {
    const { score, reviews } = projection.early_rt
    return `Early RT ${Math.round(score)}% (${reviews} ${reviews === 1 ? 'review' : 'reviews'})`
  }
  if (projection.insufficient_history) return 'Proj. not enough history yet'
  const [low, high] = projection.range50
  const wide = projection.low_confidence || high - low > MAX_RANGE_WIDTH
  const roundedLow = Math.round(low)
  const roundedHigh = Math.round(high)
  if (wide || roundedLow === roundedHigh) {
    const value = `Proj. ${Math.round(projection.projected_rt)}%`
    return wide ? `${value} · Low confidence` : value
  }
  return `Proj. ${roundedLow}–${roundedHigh}%`
}

/**
 * The league's projections for these movies, keyed by TMDb id; only movies
 * with a projection appear. Empty when the league is not in the Beta, the
 * call fails, or there is nothing to ask for -- a projection is never worth
 * failing a command over. `compute` (one movie, /movie only) projects a movie
 * with no cached projection on the spot, as opening it on the web does.
 */
export async function fetchProjections(
  leagueId: string,
  tmdbIds: number[],
  opts: { compute?: boolean } = {}
): Promise<Map<number, MovieProjection>> {
  const projections = new Map<number, MovieProjection>()
  const ids = [...new Set(tmdbIds)].filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 100)
  if (ids.length === 0) return projections

  const { data } = await getMovieProjections(leagueId, ids, opts)
  if (!data || data.enabled !== true || !data.projections) return projections

  for (const id of ids) {
    const projection = data.projections[String(id)]
    if (projection) projections.set(id, projection)
  }
  return projections
}
