/**
 * Unit tests for fit-projection-model (handler.ts): the orchestration around
 * the pure model -- loading, the training-size floor, activation through the
 * RPC, and recomputing league movies' cached projections -- against the
 * in-memory mock client and a small synthetic corpus.
 */
import { assert, assertEquals, assertExists } from '@std/assert'
import { createMockDbClient, type MockDb, type Row } from './_mock-client.ts'
import { syntheticCorpus } from './projection-synthetic.ts'
import { DEFAULT_SHRINKAGE } from './projection-features.ts'
import type { ProjectionModel } from './projection-model.ts'
import type { CorpusFilm } from './projection-types.ts'
import { isPartial } from './projection-run.ts'
import { runFitProjectionModel, runRefreshProjections } from '../fit-projection-model/handler.ts'

const NOW = '2026-10-01T10:00:00.000Z'

const corpus = syntheticCorpus({ seed: 7, firstYear: 2015, lastYear: 2025, filmsPerYear: 60, asOf: '2026-10-01' })

/** A league movie: priority 100, unsettled, credited with corpus people. */
function leagueFilm(tmdbId: number, overrides: Partial<CorpusFilm> = {}): Row {
  const template = corpus.films[corpus.films.length - 1]
  return {
    ...template,
    tmdb_id: tmdbId,
    title: `League ${tmdbId}`,
    release_date: '2026-12-01',
    us_wide_date: '2026-12-01',
    effective_release_date: '2026-12-01',
    rt_critic: null,
    rt_critic_votes: null,
    rt_settled_at: null,
    priority: 100,
    ...overrides,
  }
}

const PERSON = corpus.credits.find((c) => c.role === 'director')!.tmdb_person_id

function makeDb(extra: Partial<MockDb> = {}): MockDb {
  return {
    film_corpus: [
      ...corpus.films.map((f) => ({ ...f })),
      leagueFilm(9001),
      leagueFilm(9002, { rt_critic: 88, rt_critic_votes: 24 }),
      leagueFilm(9003),
      // Settled league movie: its score is final, nothing to project.
      leagueFilm(9004, { rt_critic: 70, rt_critic_votes: 120, rt_settled_at: '2026-09-01T00:00:00Z' }),
    ],
    film_credits: [
      ...corpus.credits.map((c) => ({ ...c })),
      { tmdb_id: 9001, tmdb_person_id: PERSON, role: 'director', billing: null },
      { tmdb_id: 9002, tmdb_person_id: 777_777, role: 'director', billing: null },
    ],
    // 777777's prior films have not been seeded yet: 9002 is partial.
    film_people: [{ tmdb_person_id: PERSON, credits_fetched_at: NOW }, { tmdb_person_id: 777_777, credits_fetched_at: null }],
    film_collections: [],
    projection_models: [],
    movie_projections: [{ tmdb_id: 9003, model_version: 1, projected_rt: 50, frozen_at: '2026-09-02T00:00:00Z', actual_rt: 64 }],
    ...extra,
  }
}

function activation(version = 7) {
  const calls: Row[] = []
  return {
    calls,
    rpc: { activate_projection_model: (args?: Row) => (calls.push(args!), version) },
  }
}

Deno.test('fit-projection-model - fits, activates through the RPC, and recomputes league movies', async () => {
  const db = makeDb()
  const { calls, rpc } = activation(7)
  const result = await runFitProjectionModel(createMockDbClient(db, { rpc }), { now: NOW, minTrainingRows: 100 })

  if ('skipped' in result) throw new Error('expected a fit')
  assertEquals(result.model_version, 7)
  assertEquals(result.targets, 3) // 9001-9003; 9004 has settled
  assertEquals(result.frozen_skipped, 1)
  assertEquals(result.projected, 2)
  assertEquals(result.failed, 0)

  assertEquals(calls.length, 1)
  const model = calls[0].p_coefficients as ProjectionModel
  assertEquals(model.format, 1)
  assertEquals(calls[0].p_metrics, result.metrics)
  assertEquals(result.metrics.training_rows, result.training_rows)
  assert(result.metrics.calibration_rows > 0)
  assert(Number.isFinite(result.metrics.mae_rt) && Number.isFinite(result.metrics.baseline_mae_rt))
  assertEquals(result.metrics.search_shrinkage, false)

  const rows = new Map(db.movie_projections.map((r) => [r.tmdb_id, r]))
  const plain = rows.get(9001)
  assertExists(plain)
  assertEquals(plain.model_version, 7)
  assertEquals(plain.computed_at, NOW)
  assertEquals(plain.partial, false)
  assertEquals(plain.includes_early_reviews, false)
  assert(plain.projected_rt > 0 && plain.projected_rt < 100)
  assert(plain.range80_lo <= plain.range50_lo && plain.range50_hi <= plain.range80_hi)

  const early = rows.get(9002)
  assertExists(early)
  assertEquals(early.partial, true)
  assertEquals(early.includes_early_reviews, true)
  assertEquals([early.early_rt_score, early.early_rt_reviews], [88, 24])

  // The frozen row keeps what was projected before release.
  assertEquals(rows.get(9003), { tmdb_id: 9003, model_version: 1, projected_rt: 50, frozen_at: '2026-09-02T00:00:00Z', actual_rt: 64 })
  assertEquals(rows.has(9004), false)
})

Deno.test('fit-projection-model - too few settled films skips without touching the model', async () => {
  const db = makeDb()
  const { calls, rpc } = activation()
  const result = await runFitProjectionModel(createMockDbClient(db, { rpc }), { now: NOW, minTrainingRows: 1_000_000 })
  assertEquals('skipped' in result && result.skipped, 'insufficient_training_rows')
  assertEquals(calls.length, 0)
  assertEquals(db.movie_projections.length, 1)
})

Deno.test('fit-projection-model - refits from the active model\'s shrinkage', async () => {
  const first = activation(1)
  const db = makeDb()
  await runFitProjectionModel(createMockDbClient(db, { rpc: first.rpc }), { now: NOW, minTrainingRows: 100 })
  const previous = first.calls[0].p_coefficients as ProjectionModel
  const shrinkage = { director: 8, writers: 2, cast: 13, label: 1 }
  db.projection_models = [{
    version: 1,
    is_active: true,
    coefficients: { ...previous, regression: { ...previous.regression, shrinkage } },
  }]

  const second = activation(2)
  const result = await runFitProjectionModel(createMockDbClient(db, { rpc: second.rpc }), { now: NOW, minTrainingRows: 100 })
  if ('skipped' in result) throw new Error('expected a fit')
  assertEquals(result.metrics.shrinkage, shrinkage)
})

Deno.test('fit-projection-model - an unreadable active model falls back to the default shrinkage', async () => {
  const db = makeDb({ projection_models: [{ version: 1, is_active: true, coefficients: { format: 0 } }] })
  const { rpc } = activation(2)
  const result = await runFitProjectionModel(createMockDbClient(db, { rpc }), { now: NOW, minTrainingRows: 100 })
  if ('skipped' in result) throw new Error('expected a fit')
  assertEquals(result.metrics.shrinkage, { ...DEFAULT_SHRINKAGE })
})

Deno.test('fit-projection-model - a failed activation throws before any projection is written', async () => {
  const db = makeDb()
  const client = createMockDbClient(db)
  client.rpc = () => Promise.resolve({ data: null, error: { message: 'permission denied' } })
  let threw = false
  try {
    await runFitProjectionModel(client, { now: NOW, minTrainingRows: 100 })
  } catch (error) {
    threw = true
    assert(String(error).includes('permission denied'))
  }
  assert(threw)
  assertEquals(db.movie_projections.length, 1)
})

Deno.test('isPartial - unexpanded people or franchise make a projection partial', () => {
  const film = { ...corpus.films[0], collection_id: 55 } as CorpusFilm
  const credits = [{ tmdb_id: film.tmdb_id, tmdb_person_id: 1, role: 'director' as const, billing: null }]
  assertEquals(isPartial(film, credits, new Set(), new Set()), false)
  assertEquals(isPartial(film, credits, new Set([1]), new Set()), true)
  assertEquals(isPartial(film, credits, new Set(), new Set([55])), true)
})

Deno.test('isPartial - cast billed below the lead line never makes a projection partial', () => {
  const film = { ...corpus.films[0], collection_id: null } as CorpusFilm
  const cast = (person: number, billing: number) => ({ tmdb_id: film.tmdb_id, tmdb_person_id: person, role: 'cast' as const, billing })
  // Ingestion expands only the top 3 billed; the 4th and 5th wait forever.
  assertEquals(isPartial(film, [cast(1, 0), cast(4, 3), cast(5, 4)], new Set([4, 5]), new Set()), false)
  assertEquals(isPartial(film, [cast(1, 2)], new Set([1]), new Set()), true)
})

Deno.test('refresh - re-projects league movies with the active model, without refitting', async () => {
  const db = makeDb()
  const fit = activation(7)
  await runFitProjectionModel(createMockDbClient(db, { rpc: fit.rpc }), { now: NOW, minTrainingRows: 100 })
  db.projection_models = [{ version: 7, is_active: true, coefficients: fit.calls[0].p_coefficients }]

  // An early Tomatometer arrives after the fit.
  const film = db.film_corpus.find((r) => r.tmdb_id === 9001)!
  Object.assign(film, { rt_critic: 35, rt_critic_votes: 60 })
  const before = { ...db.movie_projections.find((r) => r.tmdb_id === 9001)! }
  const later = '2026-10-02T19:30:00.000Z'
  const refit = activation(8)
  const result = await runRefreshProjections(createMockDbClient(db, { rpc: refit.rpc }), { now: later })

  if ('skipped' in result) throw new Error('expected a refresh')
  assertEquals(refit.calls.length, 0)
  assertEquals([result.model_version, result.targets, result.projected, result.frozen_skipped, result.failed], [7, 3, 2, 1, 0])
  const after = db.movie_projections.find((r) => r.tmdb_id === 9001)!
  assertEquals([after.model_version, after.computed_at, after.includes_early_reviews, after.early_rt_reviews], [7, later, true, 60])
  assert(after.range50_hi - after.range50_lo < before.range50_hi - before.range50_lo)
  assertEquals(db.movie_projections.find((r) => r.tmdb_id === 9003)!.frozen_at, '2026-09-02T00:00:00Z')
})

Deno.test('refresh - without a usable active model, writes nothing', async () => {
  const db = makeDb({ projection_models: [{ version: 3, is_active: true, coefficients: { format: 0 } }] })
  const result = await runRefreshProjections(createMockDbClient(db), { now: NOW })
  assertEquals(result, { skipped: 'no_active_model' })
  assertEquals(db.movie_projections.length, 1)
})

Deno.test('refresh - covers popular and viewed movies until they release', async () => {
  const seeded = activation(1)
  const db = makeDb()
  await runFitProjectionModel(createMockDbClient(db, { rpc: seeded.rpc }), { now: NOW, minTrainingRows: 100 })
  db.projection_models = [{ version: 1, is_active: true, coefficients: seeded.calls[0].p_coefficients }]
  db.movie_projections = []
  const out = { release_date: '2026-09-30', us_wide_date: '2026-09-30', effective_release_date: '2026-09-30' }
  db.film_corpus.push(
    { ...leagueFilm(9101), priority: 75 },
    { ...leagueFilm(9102, out), priority: 75 },
    { ...leagueFilm(9103, out), priority: 100 },
    { ...leagueFilm(9104), priority: 50 },
  )
  await runRefreshProjections(createMockDbClient(db), { now: NOW })
  const ids = db.movie_projections.map((r) => r.tmdb_id).filter((id) => id > 9100).sort()
  assertEquals(ids, [9101, 9103])
})

Deno.test('snapshots - keep the week\'s first projection of each movie still to open', async () => {
  const fit = activation(7)
  const db = makeDb()
  await runFitProjectionModel(createMockDbClient(db, { rpc: fit.rpc }), { now: NOW, minTrainingRows: 100 })
  db.projection_models = [{ version: 7, is_active: true, coefficients: fit.calls[0].p_coefficients }]

  // NOW is a Thursday: the fit and both refreshes fall in the week of Monday 2026-09-28.
  const snapshots = () => (db.movie_projection_snapshots ?? []).map((r) => ({ ...r }))
  const first = snapshots()
  assertEquals(first.map((r) => r.tmdb_id).sort(), [9001, 9002])
  assert(first.every((r) => r.week === '2026-09-28' && r.captured_on === '2026-10-01' && r.release_date === '2026-12-01'))

  const withReviews = first.find((r) => r.tmdb_id === 9002)!
  assertEquals([withReviews.includes_early_reviews, withReviews.early_rt_score, withReviews.early_rt_reviews], [true, 88, 24])
  assert(withReviews.prior_alpha > 0 && withReviews.prior_beta > 0)
  const preReview = first.find((r) => r.tmdb_id === 9001)!
  assertEquals([preReview.includes_early_reviews, preReview.prior_alpha], [false, null])

  // Two days later 9001 has early reviews: a second row for that week, the first one untouched.
  Object.assign(db.film_corpus.find((r) => r.tmdb_id === 9001)!, { rt_critic: 35, rt_critic_votes: 60 })
  const result = await runRefreshProjections(createMockDbClient(db), { now: '2026-10-03T19:30:00.000Z' })
  if ('skipped' in result) throw new Error('expected a refresh')
  const second = snapshots()
  assertEquals(second.length, 3)
  assertEquals(second.find((r) => r.tmdb_id === 9001 && !r.includes_early_reviews), preReview)
  assertEquals(second.find((r) => r.tmdb_id === 9002)!.captured_on, '2026-10-01')
  assertEquals(second.find((r) => r.tmdb_id === 9001 && r.includes_early_reviews)!.early_rt_reviews, 60)
})

Deno.test('accuracy - a released movie\'s earlier snapshots are scored against its Tomatometer', async () => {
  const fit = activation(7)
  const db = makeDb()
  await runFitProjectionModel(createMockDbClient(db, { rpc: fit.rpc }), { now: NOW, minTrainingRows: 100 })
  db.projection_models = [{ version: 7, is_active: true, coefficients: fit.calls[0].p_coefficients }]
  const snapshot = db.movie_projection_snapshots!.find((r) => r.tmdb_id === 9001)!

  // 9001 opens on Dec 1 and scores 40; the refresh after that scores the Oct 1 snapshot (61 days out).
  Object.assign(db.film_corpus.find((r) => r.tmdb_id === 9001)!, { rt_critic: 40, rt_critic_votes: 150 })
  const result = await runRefreshProjections(createMockDbClient(db), { now: '2026-12-05T19:30:00.000Z' })
  if ('skipped' in result) throw new Error('expected a refresh')
  const accuracy = result.accuracy!
  assertExists(accuracy.headline)
  assertEquals(accuracy.headline.films, 1)
  assertEquals(accuracy.headline.bias_rt, Math.round((40 - snapshot.projected_rt) * 10) / 10)
  assertEquals(accuracy.by_lead['1_3_months']!.films, 1)
  assertEquals(accuracy.by_lead.release_week, null)
  // One film is far too few to call drift.
  assertEquals(accuracy.drift.reasons, [])
  assertEquals(accuracy.early_review_discount.pairs, 0)
  // Released movies get no new snapshots.
  assertEquals(db.movie_projection_snapshots!.filter((r) => r.tmdb_id === 9001).length, 1)
})
