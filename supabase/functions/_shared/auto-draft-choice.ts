/**
 * What auto-draft picks next. Pure ordering over injected reads, shared by the
 * bot and by the "Would pick next" preview, so the preview cannot promise one
 * movie while the bot takes another.
 *
 * Every mode ends in the season's most popular movies, so a short wishlist or
 * a season with few projections never leaves a team without a pick.
 */

export type AutoDraftMode = 'wishlist' | 'projected' | 'popular'

/** Why a movie is next, for the preview. `rank` is its place on the player's wishlist. */
export type PickReason =
  | { type: 'ranked'; rank: number }
  | { type: 'wishlist' }
  | { type: 'projected'; points: number }
  | { type: 'popular' }
  | { type: 'unpopular' }

/** Movies considered by popularity: the first pages of TMDb's list for the season. */
export const POPULAR_PAGES = 10

/** A movie the bot has checked it may draft. */
export interface EligibleMovie {
  tmdb_id: number
  title: string
  poster_url: string | null
  release_date: string
}

export interface DraftSources<M extends EligibleMovie> {
  /** Ranked wishlist movies first, by rank; unranked ones after, in any order. */
  wishlist(): Promise<Array<{ tmdb_id: number; rank: number | null }>>
  /** One page of the season's movies, most popular first. An empty page is the end. */
  popularPage(page: number): Promise<number[]>
  /** Projected points under the league's scoring rule, for the movies that have them. */
  projectedPoints(tmdbIds: number[]): Promise<Map<number, number>>
  /** TMDb popularity, for wishlist movies too obscure for the popular pages. */
  popularity(tmdbId: number): Promise<number>
  /** The movie if it can be drafted, null if it cannot. Throws when that could not be checked. */
  verify(tmdbId: number): Promise<M | null>
}

export interface Choice<M> {
  movie: M
  reason: PickReason
}

/** Yields eligible movies in the order the bot would take them. Reads only as far as it is asked. */
export async function* draftChoices<M extends EligibleMovie>(
  mode: AutoDraftMode,
  taken: ReadonlySet<number>,
  sources: DraftSources<M>,
): AsyncGenerator<Choice<M>> {
  const seen = new Set(taken)
  for await (const { tmdbId, reason } of orderedIds(mode, seen, sources)) {
    if (seen.has(tmdbId)) continue
    seen.add(tmdbId)
    const movie = await sources.verify(tmdbId)
    if (movie) yield { movie, reason }
  }
}

async function* orderedIds<M extends EligibleMovie>(
  mode: AutoDraftMode,
  seen: ReadonlySet<number>,
  sources: DraftSources<M>,
): AsyncGenerator<{ tmdbId: number; reason: PickReason }> {
  if (mode === 'wishlist') yield* wishlistIds(seen, sources)
  if (mode === 'projected') yield* projectedIds(seen, sources)
  for await (const tmdbId of popularIds(sources)) yield { tmdbId, reason: { type: 'popular' } }
}

async function* popularIds<M extends EligibleMovie>(sources: DraftSources<M>): AsyncGenerator<number> {
  for (let page = 1; page <= POPULAR_PAGES; page++) {
    const ids = await sources.popularPage(page)
    if (ids.length === 0) return
    yield* ids
  }
}

async function* wishlistIds<M extends EligibleMovie>(
  seen: ReadonlySet<number>,
  sources: DraftSources<M>,
): AsyncGenerator<{ tmdbId: number; reason: PickReason }> {
  const wishlist = (await sources.wishlist()).filter((item) => !seen.has(item.tmdb_id))
  const ranked = wishlist.filter((item) => item.rank !== null).sort((a, b) => a.rank! - b.rank!)
  for (const item of ranked) yield { tmdbId: item.tmdb_id, reason: { type: 'ranked', rank: item.rank! } }

  // The popular pages are already in order, so they place most of the rest
  // without a lookup per movie.
  const unranked = new Set(wishlist.filter((item) => item.rank === null).map((item) => item.tmdb_id))
  if (unranked.size === 0) return
  for await (const tmdbId of popularIds(sources)) {
    if (!unranked.delete(tmdbId)) continue
    yield { tmdbId, reason: { type: 'wishlist' } }
    if (unranked.size === 0) return
  }
  const rest: Array<{ tmdbId: number; popularity: number }> = []
  for (const batch of batches([...unranked], 8)) {
    rest.push(...await Promise.all(batch.map(async (tmdbId) => ({ tmdbId, popularity: await sources.popularity(tmdbId) }))))
  }
  rest.sort((a, b) => b.popularity - a.popularity || a.tmdbId - b.tmdbId)
  for (const { tmdbId } of rest) yield { tmdbId, reason: { type: 'wishlist' } }
}

async function* projectedIds<M extends EligibleMovie>(
  seen: ReadonlySet<number>,
  sources: DraftSources<M>,
): AsyncGenerator<{ tmdbId: number; reason: PickReason }> {
  const pool: number[] = []
  for await (const tmdbId of popularIds(sources)) if (!seen.has(tmdbId)) pool.push(tmdbId)
  const points = await sources.projectedPoints(pool)
  // A stable sort: equal projections stay in popularity order.
  const ordered = pool.filter((id) => points.has(id)).sort((a, b) => points.get(b)! - points.get(a)!)
  for (const tmdbId of ordered) yield { tmdbId, reason: { type: 'projected', points: points.get(tmdbId)! } }
}

function* batches<T>(items: T[], size: number): Generator<T[]> {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size)
}

export interface CounterpickOption {
  movie_id: string
  tmdb_id: number
  title: string
  poster_url: string | null
  release_date: string
}

export interface CounterpickSources {
  projectedPoints(tmdbIds: number[]): Promise<Map<number, number>>
  popularity(tmdbId: number): Promise<number>
}

/**
 * Counterpicks score the opposite of what the movie earns, so the bot wants
 * the likeliest flop: the lowest projection, or when nothing left has one, the
 * least popular movie. One rule in every mode, since a wishlist says nothing
 * about flops. A movie opening after the season can never score, so it is only
 * used when there is nothing else.
 */
export async function orderCounterpicks(
  options: CounterpickOption[],
  seasonEnd: string,
  sources: CounterpickSources,
): Promise<Array<Choice<CounterpickOption>>> {
  const inSeason = options.filter((option) => option.release_date <= seasonEnd)
  const pool = inSeason.length > 0 ? inSeason : options
  const points = await sources.projectedPoints(pool.map((option) => option.tmdb_id))
  const projected = pool
    .filter((option) => points.has(option.tmdb_id))
    .sort((a, b) => points.get(a.tmdb_id)! - points.get(b.tmdb_id)!)
    .map((movie) => ({ movie, reason: { type: 'projected', points: points.get(movie.tmdb_id)! } as PickReason }))
  if (projected.length > 0) return projected

  const popularity = new Map<number, number>()
  for (const batch of batches(pool, 8)) {
    await Promise.all(batch.map(async ({ tmdb_id }) => { popularity.set(tmdb_id, await sources.popularity(tmdb_id)) }))
  }
  return [...pool]
    .sort((a, b) => popularity.get(a.tmdb_id)! - popularity.get(b.tmdb_id)! || a.title.localeCompare(b.title))
    .map((movie) => ({ movie, reason: { type: 'unpopular' } as PickReason }))
}
