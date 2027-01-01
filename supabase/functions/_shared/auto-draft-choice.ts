/**
 * What auto-draft picks next. Pure ordering over injected reads, shared by the
 * bot and by the "Would pick next" preview, so the preview cannot promise one
 * movie while the bot takes another.
 *
 * Every mode ends in the season's most popular movies, so a short wishlist or
 * a season with few projections never leaves a team without a pick.
 *
 * Some movies have a Tomatometer before they open. That score beats any
 * projection, and one that would cost points rules the movie out, except where
 * the player ranked it themselves.
 */

export type AutoDraftMode = 'wishlist' | 'projected' | 'popular'

/** Why a movie is next, for the preview. `rank` is its place on the player's wishlist. */
export type PickReason =
  | { type: 'ranked'; rank: number }
  | { type: 'wishlist' }
  | { type: 'projected'; points: number }
  | { type: 'scored'; points: number }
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
  /** Points for movies that already have a Tomatometer, under the league's scoring rule. */
  scoredPoints(tmdbIds: number[]): Promise<Map<number, number>>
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
    yield* await withoutKnownFlops(ids, sources)
  }
}

async function withoutKnownFlops<M extends EligibleMovie>(tmdbIds: number[], sources: DraftSources<M>): Promise<number[]> {
  const scored = await sources.scoredPoints(tmdbIds)
  return tmdbIds.filter((id) => (scored.get(id) ?? 0) >= 0)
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
  const unrankedIds = wishlist.filter((item) => item.rank === null).map((item) => item.tmdb_id)
  if (unrankedIds.length === 0) return
  const unranked = new Set(await withoutKnownFlops(unrankedIds, sources))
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
  const expected = await expectedPoints(pool, sources)
  // A stable sort: equal points stay in popularity order.
  const ordered = pool.filter((id) => expected.has(id)).sort((a, b) => expected.get(b)!.points - expected.get(a)!.points)
  for (const tmdbId of ordered) yield { tmdbId, reason: expected.get(tmdbId)! }
}

/** What each movie should earn: its Tomatometer if it has one, else its projection. */
async function expectedPoints(
  tmdbIds: number[], sources: Pick<DraftSources<EligibleMovie>, 'projectedPoints' | 'scoredPoints'>,
): Promise<Map<number, Extract<PickReason, { points: number }>>> {
  const [projected, scored] = await Promise.all([sources.projectedPoints(tmdbIds), sources.scoredPoints(tmdbIds)])
  const expected = new Map<number, Extract<PickReason, { points: number }>>()
  for (const [id, points] of projected) expected.set(id, { type: 'projected', points })
  for (const [id, points] of scored) expected.set(id, { type: 'scored', points })
  return expected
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

export type CounterpickSources = Pick<DraftSources<EligibleMovie>, 'projectedPoints' | 'scoredPoints' | 'popularity'>

/**
 * Counterpicks score the opposite of what the movie earns, so the bot wants the
 * likeliest flop, whatever the mode: a wishlist says nothing about flops.
 *
 * 1. Movies expected to lose points, worst first.
 * 2. Movies nothing is known about, least popular first.
 * 3. Movies expected to earn points, lowest first: these cost the
 *    counterpicker, so having the only projection must not put one on top.
 *
 * Fantasy Critic ranks by how often other leagues counterpick a game, counting
 * only games in at least three leagues. That needs far more leagues than this
 * app has. A movie opening after the season can never score, so it is used only
 * when there is nothing else.
 */
export async function* counterpickOrder(
  options: CounterpickOption[],
  seasonEnd: string,
  sources: CounterpickSources,
): AsyncGenerator<Choice<CounterpickOption>> {
  const inSeason = options.filter((option) => option.release_date <= seasonEnd)
  const pool = inSeason.length > 0 ? inSeason : options
  const expected = await expectedPoints(pool.map((option) => option.tmdb_id), sources)
  const known = pool
    .filter((option) => expected.has(option.tmdb_id))
    .map((movie) => ({ movie, reason: expected.get(movie.tmdb_id)! }))
    .sort((a, b) => a.reason.points - b.reason.points)
  yield* known.filter(({ reason }) => reason.points < 0)

  const unknown: Array<{ movie: CounterpickOption; popularity: number }> = []
  for (const batch of batches(pool.filter((option) => !expected.has(option.tmdb_id)), 8)) {
    unknown.push(...await Promise.all(batch.map(async (movie) => ({ movie, popularity: await sources.popularity(movie.tmdb_id) }))))
  }
  unknown.sort((a, b) => a.popularity - b.popularity || a.movie.title.localeCompare(b.movie.title))
  for (const { movie } of unknown) yield { movie, reason: { type: 'unpopular' } }

  yield* known.filter(({ reason }) => reason.points >= 0)
}
