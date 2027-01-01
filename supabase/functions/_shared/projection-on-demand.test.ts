/**
 * Unit tests for on-view projection: it must give a movie the same numbers as
 * the daily job, join the movie to the corpus, and leave released, unknown
 * and frozen movies alone.
 */
import { assert, assertEquals, assertExists } from '@std/assert'
import { createMockDbClient, type MockDb, type Row, stubFetch } from './_mock-client.ts'
import { loadCorpus, loadCorpusFor, newHistoryCache, normalizeFilm } from './projection-corpus.ts'
import { buildCorpusIndex, rawFeatures } from './projection-features.ts'
import { fitProjectionModel, trainingRows } from './projection-model.ts'
import { projectOnDemand } from './projection-on-demand.ts'
import { syntheticCorpus } from './projection-synthetic.ts'

const NOW = '2026-10-01T10:00:00.000Z'
const corpus = syntheticCorpus({ seed: 7, firstYear: 2015, lastYear: 2025, filmsPerYear: 60, asOf: '2026-10-01' })
const { model } = fitProjectionModel(trainingRows(buildCorpusIndex(corpus.films, corpus.credits), corpus.films), {})
const last = corpus.films[corpus.films.length - 1]
const cast = corpus.credits.filter((c) => c.tmdb_id === last.tmdb_id)

function film(tmdbId: number, overrides: Row = {}): Row {
  return {
    ...last, tmdb_id: tmdbId, title: `Film ${tmdbId}`, priority: 0, metadata_fetched_at: NOW,
    release_date: '2026-12-01', us_wide_date: '2026-12-01', effective_release_date: '2026-12-01',
    rt_critic: null, rt_critic_votes: null, rt_settled_at: null, ...overrides,
  }
}

function makeDb(...films: Row[]): MockDb {
  return {
    film_corpus: [...corpus.films.map((f) => ({ ...f })), ...films],
    film_credits: [...corpus.credits, ...films.flatMap((f) => cast.map((c) => ({ ...c, tmdb_id: f.tmdb_id })))].map((c) => ({ ...c })),
    film_people: [...new Set(corpus.credits.map((c) => c.tmdb_person_id))].map((id) => ({ tmdb_person_id: id, credits_fetched_at: NOW })),
    film_collections: [],
    projection_models: [{ version: 4, is_active: true, coefficients: model }],
    movie_projections: [],
  }
}

const options = () => ({ tmdbToken: 'tok', now: NOW, cache: newHistoryCache() })

/** Answers TMDb movie details for one id, credited with the synthetic corpus's people. */
const details = (id: number, date: string) => (url: string) =>
  url.includes(`/movie/${id}?`)
    ? new Response(JSON.stringify({
      id, title: 'Opened', release_date: date, original_language: 'en', genres: last.genre_ids.map((g) => ({ id: g, name: '' })),
      production_companies: [], keywords: { keywords: [] },
      credits: { cast: [], crew: [{ id: cast.find((c) => c.role === 'director')!.tmdb_person_id, name: 'D', job: 'Director' }] },
      release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ type: 3, release_date: `${date}T00:00:00.000Z` }] }] },
    }), { status: 200 })
    : new Response('{}', { status: 404 })

Deno.test('loadCorpusFor - the trimmed corpus gives the same features as the whole one', async () => {
  const collection = corpus.films.find((f) => f.collection_id != null)?.collection_id ?? null
  assertExists(collection)
  const db = makeDb(film(9001), film(9002, { collection_id: collection }))
  const client = createMockDbClient(db)
  const whole = await loadCorpus(client)
  const wholeIndex = buildCorpusIndex(whole.films, whole.credits)
  for (const id of [9001, 9002]) {
    const target = normalizeFilm(db.film_corpus.find((f) => f.tmdb_id === id)!)
    const part = await loadCorpusFor(client, [target])
    assert(part.credits.length < whole.credits.length)
    const features = rawFeatures(buildCorpusIndex(part.films, part.credits), target)
    assertExists(features.trackRecords.director)
    assertEquals(features, rawFeatures(wholeIndex, target))
  }
})

Deno.test('projectOnDemand - a movie new to the corpus is added, projected and cached', async () => {
  const db = makeDb()
  const { calls, restore } = stubFetch(details(9001, '2026-12-01'))
  try {
    const row = await projectOnDemand(createMockDbClient(db), 9001, options())
    assertExists(row)
    assertEquals([row.tmdb_id, row.model_version], [9001, 4])
    assertEquals(db.movie_projections, [row])
    const added = db.film_corpus.find((f) => f.tmdb_id === 9001)!
    assertEquals([added.priority, added.seed_source, added.metadata_fetched_at], [75, 'viewed', NOW])
    // TMDb only: MDBList quota is never spent on a player's view.
    assert(calls.length === 1 && calls[0].url.includes('api.themoviedb.org'))
  } finally {
    restore()
  }
})

Deno.test('projectOnDemand - a movie already in the corpus needs no TMDb call', async () => {
  const db = makeDb(film(9001))
  const { calls, restore } = stubFetch()
  try {
    assertExists(await projectOnDemand(createMockDbClient(db), 9001, options()))
    assertEquals(calls.length, 0)
    assertEquals(db.film_corpus.find((f) => f.tmdb_id === 9001)!.priority, 75)
  } finally {
    restore()
  }
})

Deno.test('projectOnDemand - released and unknown movies are neither projected nor added', async () => {
  const db = makeDb(film(9001, { effective_release_date: '2026-10-01' }))
  const size = db.film_corpus.length
  const { restore } = stubFetch(details(9002, '2026-09-01'))
  try {
    for (const id of [9001, 9002, 9003]) {
      assertEquals(await projectOnDemand(createMockDbClient(db), id, options()), null)
    }
    assertEquals([db.film_corpus.length, db.movie_projections.length], [size, 0])
    assertEquals(db.film_corpus.find((f) => f.tmdb_id === 9001)!.priority, 0)
  } finally {
    restore()
  }
})

Deno.test('projectOnDemand - never overwrites a cached row, and needs an active model', async () => {
  const db = makeDb(film(9001))
  const frozen = { tmdb_id: 9001, projected_rt: 50, frozen_at: NOW }
  db.movie_projections = [{ ...frozen }]
  await projectOnDemand(createMockDbClient(db), 9001, options())
  assertEquals(db.movie_projections, [frozen])
  db.projection_models = []
  assertEquals(await projectOnDemand(createMockDbClient(db), 9001, options()), null)
})
