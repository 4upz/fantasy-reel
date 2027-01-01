/**
 * Unit tests for projection-accuracy.ts: joining snapshots to outcomes, the
 * one-forecast-per-film rule, the drift test and the early-review discount fit.
 */
import { assert, assertEquals } from '@std/assert'
import {
  accuracyDrift,
  DRIFT_MIN_FILMS,
  earlyReviewPairs,
  fitEarlyReviewDiscount,
  isoWeek,
  leadBucket,
  type ProjectionOutcome,
  type ProjectionSnapshot,
  type ScoredSnapshot,
  scoreSnapshots,
  summarizeAccuracy,
} from './projection-accuracy.ts'
import { updateBetaPrior } from './projection-model.ts'

function snapshot(overrides: Partial<ProjectionSnapshot> = {}): ProjectionSnapshot {
  return {
    tmdb_id: 1,
    captured_on: '2026-11-01',
    includes_early_reviews: false,
    model_version: 2,
    projected_rt: 70,
    baseline_rt: 65,
    range50_lo: 60,
    range50_hi: 80,
    range80_lo: 45,
    range80_hi: 90,
    early_rt_score: null,
    early_rt_reviews: null,
    prior_alpha: null,
    prior_beta: null,
    ...overrides,
  }
}

const outcome = (actual_rt: number, release_date = '2026-12-01', settled = true): ProjectionOutcome => ({
  release_date,
  actual_rt,
  settled,
})

const scored = (overrides: Partial<ScoredSnapshot> = {}): ScoredSnapshot => ({
  ...snapshot(),
  ...outcome(70),
  lead_days: 30,
  ...overrides,
})

Deno.test('isoWeek - Monday of the week, like date_trunc', () => {
  assertEquals(isoWeek('2026-12-31'), '2026-12-28') // Thursday
  assertEquals(isoWeek('2026-12-28'), '2026-12-28') // Monday
  assertEquals(isoWeek('2027-01-03'), '2026-12-28') // Sunday
})

Deno.test('leadBucket - edges match the projection_accuracy view', () => {
  assertEquals([0, 6, 7, 29, 30, 89, 90].map(leadBucket), [
    'release_week', 'release_week', '1_4_weeks', '1_4_weeks', '1_3_months', '1_3_months', '3_months_plus',
  ])
})

Deno.test('scoreSnapshots - only released movies, only snapshots made by release day', () => {
  const rows = scoreSnapshots(
    [
      snapshot({ tmdb_id: 1, captured_on: '2026-11-01' }),
      snapshot({ tmdb_id: 1, captured_on: '2026-12-02' }), // after release
      snapshot({ tmdb_id: 2 }), // no outcome yet
    ],
    new Map([[1, outcome(50)]]),
  )
  assertEquals(rows.map((r) => [r.tmdb_id, r.lead_days, r.actual_rt]), [[1, 30, 50]])
})

Deno.test('summarizeAccuracy - one forecast per film, the freshest that qualifies', () => {
  const rows = [
    // Film 1, watched for months: only its 10-days-out snapshot is the headline.
    scored({ tmdb_id: 1, lead_days: 120, projected_rt: 90, actual_rt: 50 }),
    scored({ tmdb_id: 1, lead_days: 40, projected_rt: 80, actual_rt: 50 }),
    scored({ tmdb_id: 1, lead_days: 10, projected_rt: 60, actual_rt: 50 }),
    scored({ tmdb_id: 1, lead_days: 2, projected_rt: 52, actual_rt: 50 }),
    scored({ tmdb_id: 1, lead_days: 2, includes_early_reviews: true, projected_rt: 51, actual_rt: 50 }),
    // Film 2: one snapshot, inside both ranges.
    scored({ tmdb_id: 2, lead_days: 20, projected_rt: 70, baseline_rt: 60, actual_rt: 75, settled: false }),
  ]
  const summary = summarizeAccuracy(rows)
  assertEquals(summary.headline, {
    films: 2,
    mae_rt: 7.5, // |50-60| and |75-70|
    baseline_mae_rt: 15, // |50-65| and |75-60|
    bias_rt: -2.5,
    cover50: 0.5, // 50 is below film 1's 60-80
    cover80: 1,
  })
  assertEquals(summary.by_lead.release_week!.mae_rt, 2)
  assertEquals(summary.by_lead['1_3_months']!.mae_rt, 30)
  assertEquals(summary.by_lead['3_months_plus']!.mae_rt, 40)
  assertEquals(summary.by_lead['1_4_weeks']!.films, 2)
  assertEquals(summary.with_early_reviews!.films, 1)
  assertEquals(summary.settled_films, 1)
})

Deno.test('accuracyDrift - silent below the minimum, then names what is off', () => {
  const today = '2027-01-15'
  const film = (i: number, projected: number, actual: number, lo = 60, hi = 80) =>
    scored({ tmdb_id: i, projected_rt: projected, actual_rt: actual, baseline_rt: actual + 10, range50_lo: lo, range50_hi: hi })

  const few = Array.from({ length: DRIFT_MIN_FILMS - 1 }, (_, i) => film(i, 80, 30))
  assertEquals(accuracyDrift(few, today).reasons, [])

  // MAE 6 vs baseline 10, half inside the 50% range.
  const healthy = Array.from({ length: 12 }, (_, i) => film(i, 70, i % 2 ? 66 : 78, 65, 75))
  assertEquals(accuracyDrift(healthy, today).reasons, [])

  const high = Array.from({ length: 12 }, (_, i) => film(i, 80, 50))
  const reasons = accuracyDrift(high, today).reasons
  assertEquals(reasons.length, 3)
  assert(reasons[0].startsWith('MAE 30 is worse than the genre baseline'))
  assertEquals(reasons[1], 'projections run 30 points high on average')
  assertEquals(reasons[2], '0% of scores landed in the 50% range')

  // Films released before the window do not count.
  const old = high.map((r) => ({ ...r, release_date: '2026-06-01' }))
  assertEquals(accuracyDrift(old, today), { stats: null, reasons: [] })
})

Deno.test('earlyReviewPairs - first early-review snapshot per film, settled scores only', () => {
  const withPrior = { includes_early_reviews: true, prior_alpha: 7, prior_beta: 3, early_rt_score: 90, early_rt_reviews: 20 }
  const pairs = earlyReviewPairs([
    scored({ tmdb_id: 1, ...withPrior, captured_on: '2026-11-20', early_rt_reviews: 80 }),
    scored({ tmdb_id: 1, ...withPrior, captured_on: '2026-11-13' }),
    scored({ tmdb_id: 2, ...withPrior, settled: false }),
    scored({ tmdb_id: 3, ...withPrior, prior_alpha: null }), // backfilled: no prior
    scored({ tmdb_id: 4 }), // no early reviews
  ])
  assertEquals(pairs, [{ tmdb_id: 1, prior: { alpha: 7, beta: 3 }, early: { score: 90, reviews: 20 }, actual_rt: 70 }])
})

Deno.test('fitEarlyReviewDiscount - recovers a weight from the final scores, and flags too few pairs', () => {
  assertEquals(fitEarlyReviewDiscount([], 0.5), {
    pairs: 0, current: 0.5, current_mae_rt: null, best: null, best_mae_rt: null, sufficient: false,
  })

  // Finals generated at weight 0.3: the fit should prefer it over the current 0.5.
  const pairs = Array.from({ length: 40 }, (_, i) => {
    const prior = { alpha: 6 + (i % 5), beta: 4 + (i % 3) }
    const early = { score: 20 + ((i * 37) % 80), reviews: 20 + (i % 4) * 30 }
    const { alpha, beta } = updateBetaPrior(prior, early, 0.3)
    return { tmdb_id: i, prior, early, actual_rt: (100 * alpha) / (alpha + beta) }
  })
  const fit = fitEarlyReviewDiscount(pairs, 0.5)
  assertEquals([fit.pairs, fit.best, fit.best_mae_rt, fit.sufficient], [40, 0.3, 0, true])
  assert(fit.current_mae_rt! > 0)
  assertEquals(fitEarlyReviewDiscount(pairs.slice(0, 3), 0.5).sufficient, false)
})
