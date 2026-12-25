/**
 * When a movie releases, from TMDb's per-country release dates.
 *
 * TMDb's top-level `release_date` is the movie's *primary* release: its first
 * theatrical opening anywhere. Hollywood films routinely open abroad on a
 * Wednesday before the US Friday, and some open abroad weeks or months
 * earlier, so that date made movies count as released (points, release-day
 * posts, bid locks) before anyone in the US could see them. A US movie
 * therefore releases on its US date.
 *
 * An international movie releases on its home country's date. Its US date can
 * trail that by months, or slip, long after critics have scored it. Every
 * `movies.release_date` comes from `movieReleaseDate`.
 */

export interface TMDbReleaseDate {
  type: number
  release_date: string
  certification: string
  note?: string
}

/** The `/movie/{id}/release_dates` payload (or `append_to_response=release_dates`). */
export interface TMDbReleaseDates {
  results: Array<{ iso_3166_1: string; release_dates: TMDbReleaseDate[] }>
}

/** TMDb release types. Premieres (1, festivals) and physical/TV (5, 6) never count. */
export const RELEASE_TYPE = { limited: 2, wide: 3, digital: 4 } as const

/**
 * How much earlier a limited release must open than the wide one to count as
 * the release. A platform release (NY/LA, expanding weeks later) opens well
 * before its wide date; IMAX early-access and fan-event screenings land a few
 * days before it, and are not when the movie came out.
 */
const PLATFORM_RELEASE_LEAD_DAYS = 7

function countryReleases(releaseDates: TMDbReleaseDates | undefined | null, country: string): TMDbReleaseDate[] {
  return releaseDates?.results?.find((r) => r.iso_3166_1 === country)?.release_dates ?? []
}

/** Earliest date (YYYY-MM-DD) of one release type in a country, or null. */
function earliestDate(
  releaseDates: TMDbReleaseDates | undefined | null,
  country: string,
  type: number,
): string | null {
  const dates = countryReleases(releaseDates, country)
    .filter((r) => r.type === type && /^\d{4}-\d{2}-\d{2}/.test(r.release_date ?? ''))
    .map((r) => r.release_date.slice(0, 10))
    .sort()
  return dates[0] ?? null
}

export function usReleases(releaseDates: TMDbReleaseDates | undefined | null): TMDbReleaseDate[] {
  return countryReleases(releaseDates, 'US')
}

/** Earliest US date (YYYY-MM-DD) of one release type, or null. */
export function earliestUsDate(releaseDates: TMDbReleaseDates | undefined | null, type: number): string | null {
  return earliestDate(releaseDates, 'US', type)
}

function daysBetween(earlier: string, later: string): number {
  return (Date.parse(later) - Date.parse(earlier)) / 86_400_000
}

/**
 * The date a movie opened (or opens) in one country, or null when TMDb lists
 * no release there:
 *
 * 1. The wide theatrical date, unless a limited release opened at least
 *    PLATFORM_RELEASE_LEAD_DAYS earlier -- then that limited date.
 * 2. A limited-only theatrical release.
 * 3. A digital/streaming premiere, when there is no theatrical run.
 */
function countryReleaseDate(releaseDates: TMDbReleaseDates | undefined | null, country: string): string | null {
  const wide = earliestDate(releaseDates, country, RELEASE_TYPE.wide)
  const limited = earliestDate(releaseDates, country, RELEASE_TYPE.limited)
  if (wide && limited && daysBetween(limited, wide) >= PLATFORM_RELEASE_LEAD_DAYS) return limited
  return wide ?? limited ?? earliestDate(releaseDates, country, RELEASE_TYPE.digital)
}

/** The TMDb movie details fields a release date is judged from. */
export interface TMDbReleaseInfo {
  /** ISO 3166-1 codes of where the movie is from. Not where it was financed (`production_countries`). */
  origin_country?: string[] | null
  release_dates?: TMDbReleaseDates | null
  /** TMDb's primary date. */
  release_date?: string | null
}

/**
 * The date a movie releases for the game:
 *
 * 1. International (TMDb gives an `origin_country`, and the US is not one):
 *    its home country's date -- the earliest, when it has several homes.
 * 2. Otherwise, or with no home date listed: the US date.
 * 3. TMDb's primary date when neither is listed, so a movie without US
 *    distribution stays draftable.
 *
 * Projections' `film_corpus.effective_release_date` stays on US dates on
 * purpose, wide first (a model feature, not when points start).
 */
export function movieReleaseDate(movie: TMDbReleaseInfo): string | null {
  const origins = movie.origin_country ?? []
  const homeDates = origins.includes('US') ? [] : origins
    .map((country) => countryReleaseDate(movie.release_dates, country))
    .filter((date) => date !== null)
    .sort()
  return homeDates[0] ?? countryReleaseDate(movie.release_dates, 'US') ?? (movie.release_date || null)
}
