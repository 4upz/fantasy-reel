import { assertEquals, assertRejects } from '@std/assert'
import { type AutoDraftMode, type CounterpickOption, counterpickOrder, draftChoices, type DraftSources, type EligibleMovie } from './auto-draft-choice.ts'

interface Fixture {
  wishlist?: Array<[id: number, rank: number | null]>
  pages?: number[][]
  points?: Record<number, number>
  /** Points of movies that already have a Tomatometer. */
  scored?: Record<number, number>
  popularity?: Record<number, number>
  ineligible?: number[]
  unreachable?: number[]
}

const pick = (ids: number[], from: Record<number, number> = {}) => new Map(ids.filter((id) => id in from).map((id) => [id, from[id]]))

function sources(fixture: Fixture, verified: number[] = [], pagesRead: number[] = []): DraftSources<EligibleMovie> {
  return {
    wishlist: () => Promise.resolve((fixture.wishlist ?? []).map(([tmdb_id, rank]) => ({ tmdb_id, rank }))),
    popularPage(page) {
      pagesRead.push(page)
      return Promise.resolve(fixture.pages?.[page - 1] ?? [])
    },
    projectedPoints: (ids) => Promise.resolve(pick(ids, fixture.points)),
    scoredPoints: (ids) => Promise.resolve(pick(ids, fixture.scored)),
    popularity: (id) => Promise.resolve(fixture.popularity?.[id] ?? 0),
    verify(tmdb_id) {
      verified.push(tmdb_id)
      if (fixture.unreachable?.includes(tmdb_id)) return Promise.reject(new Error('TMDb is down'))
      if (fixture.ineligible?.includes(tmdb_id)) return Promise.resolve(null)
      return Promise.resolve({ tmdb_id, title: `Movie ${tmdb_id}`, poster_url: null, release_date: '2027-06-01' })
    },
  }
}

async function order(mode: AutoDraftMode, fixture: Fixture, taken: number[] = []) {
  const result: Array<[number, string]> = []
  for await (const { movie, reason } of draftChoices(mode, new Set(taken), sources(fixture))) result.push([movie.tmdb_id, reason.type])
  return result
}

Deno.test('wishlist: ranked in order, then the rest by popularity, then the most popular in the season', async () => {
  assertEquals(await order('wishlist', {
    // 40 and 41 are too obscure for the popular pages.
    wishlist: [[40, null], [12, null], [30, 2], [41, null], [31, 1], [11, null]],
    pages: [[10, 11], [12, 13]],
    popularity: { 40: 1, 41: 5 },
  }), [
    [31, 'ranked'], [30, 'ranked'], [11, 'wishlist'], [12, 'wishlist'], [41, 'wishlist'], [40, 'wishlist'], [10, 'popular'], [13, 'popular'],
  ])
})

Deno.test('a ranked pick keeps its own number after earlier ranks are drafted', async () => {
  const first = await draftChoices('wishlist', new Set([1]), sources({ wishlist: [[1, 1], [2, 2]] })).next()
  assertEquals(first.value?.reason, { type: 'ranked', rank: 2 })
})

Deno.test('drafted and ineligible movies are passed over in every mode', async () => {
  const fixture = { wishlist: [[1, 1], [2, 2], [3, null]] as Array<[number, number | null]>, pages: [[4, 5, 6]], points: { 4: 30, 5: 20 }, ineligible: [2, 5] }
  assertEquals((await order('wishlist', fixture, [1, 4])).map(([id]) => id), [3, 6])
  assertEquals((await order('projected', fixture, [4])).map(([id]) => id), [6])
  assertEquals((await order('popular', fixture, [4])).map(([id]) => id), [6])
})

Deno.test('projected: highest points first, ties by popularity, unprojected movies after by popularity', async () => {
  assertEquals(await order('projected', { pages: [[1, 2, 3], [4, 5]], points: { 2: 10, 4: 27.5, 5: 10 } }), [
    [4, 'projected'], [2, 'projected'], [5, 'projected'], [1, 'popular'], [3, 'popular'],
  ])
})

Deno.test('projected with no projections at all is just the popular list', async () => {
  assertEquals(await order('projected', { pages: [[1, 2]] }), [[1, 'popular'], [2, 'popular']])
})

Deno.test('a movie already scored below zero is drafted only when the player ranked it', async () => {
  const fixture = {
    wishlist: [[1, 1], [2, null], [3, null]] as Array<[number, number | null]>,
    pages: [[4], [5, 2, 3]], scored: { 1: -10, 2: -5, 4: -18, 5: 12 },
  }
  assertEquals(await order('wishlist', fixture), [[1, 'ranked'], [3, 'wishlist'], [5, 'popular']])
  assertEquals((await order('popular', fixture)).map(([id]) => id), [5, 3])
})

Deno.test('projected: a Tomatometer replaces the projection', async () => {
  assertEquals(await order('projected', { pages: [[1, 2, 3]], points: { 1: 30, 2: 20 }, scored: { 1: 4, 3: 25 } }), [
    [3, 'scored'], [2, 'projected'], [1, 'scored'],
  ])
})

Deno.test('an empty wishlist falls straight through to popular', async () => {
  assertEquals(await order('wishlist', { pages: [[1]] }), [[1, 'popular']])
})

Deno.test('a failed check stops the choice instead of settling for a worse movie', async () => {
  await assertRejects(() => draftChoices('wishlist', new Set(), sources({ wishlist: [[1, 1], [2, 2]], unreachable: [1] })).next(), Error, 'TMDb is down')
})

Deno.test('asking for one pick reads only what that pick needs', async () => {
  const verified: number[] = []
  const pagesRead: number[] = []
  await draftChoices('wishlist', new Set(), sources({ wishlist: [[1, 1], [2, 2]], pages: [[3]] }, verified, pagesRead)).next()
  assertEquals([verified, pagesRead], [[1], []])
})

const option = (tmdb_id: number, release_date = '2027-06-01'): CounterpickOption => ({
  movie_id: `movie-${tmdb_id}`, tmdb_id, title: `Movie ${tmdb_id}`, poster_url: null, release_date,
})
const counterpicks = async (options: CounterpickOption[], fixture: Fixture) => {
  const result: Array<[number, string]> = []
  for await (const { movie, reason } of counterpickOrder(options, '2027-12-31', sources(fixture))) result.push([movie.tmdb_id, reason.type])
  return result
}

Deno.test('counterpicks: expected flops worst first, then unknowns least popular first, then expected hits', async () => {
  assertEquals(await counterpicks([1, 2, 3, 4, 5, 6].map((id) => option(id)), {
    points: { 1: 5, 3: -4, 6: -12 }, scored: { 5: 20 }, popularity: { 2: 90, 4: 7 },
  }), [[6, 'projected'], [3, 'projected'], [4, 'unpopular'], [2, 'unpopular'], [1, 'projected'], [5, 'scored']])
})

Deno.test('the only projected movie is not counterpicked when it is expected to do well', async () => {
  assertEquals((await counterpicks([option(1), option(2)], { points: { 1: 25 } }))[0], [2, 'unpopular'])
})

Deno.test('counterpicks trust a Tomatometer over a projection', async () => {
  assertEquals((await counterpicks([option(1), option(2)], { points: { 1: -15, 2: -3 }, scored: { 1: 30 } }))[0], [2, 'projected'])
})

Deno.test('a movie opening after the season is counterpicked only when nothing else is left', async () => {
  const late = option(9, '2028-02-01')
  assertEquals(await counterpicks([late, option(1)], { popularity: { 1: 90, 9: 0 } }), [[1, 'unpopular']])
  assertEquals(await counterpicks([late], {}), [[9, 'unpopular']])
  assertEquals(await counterpicks([], {}), [])
})
