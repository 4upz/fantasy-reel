/**
 * Live accuracy of projections: how far the projections made before release
 * landed from the real Tomatometer, by how long before release they were
 * made, and whether early reviews are weighted right. Pure; the daily refresh
 * in fit-projection-model writes the snapshots it reads
 * (movie_projection_snapshots) and stores its summary in job_runs.metadata.
 *
 * Every figure counts films, not snapshots: a movie projected weekly for six
 * months would otherwise outweigh a movie added a week before release.
 */
import { type BetaParams, type EarlyReviews, updateBetaPrior } from './projection-model.ts'

/** One stored snapshot (a movie_projection_snapshots row, numbers coerced). */
export interface ProjectionSnapshot {
  tmdb_id: number
  captured_on: string
  includes_early_reviews: boolean
  model_version: number
  projected_rt: number
  baseline_rt: number
  range50_lo: number
  range50_hi: number
  range80_lo: number
  range80_hi: number
  early_rt_score: number | null
  early_rt_reviews: number | null
  prior_alpha: number | null
  prior_beta: number | null
}

/** What the movie actually scored, from film_corpus. */
export interface ProjectionOutcome {
  release_date: string
  actual_rt: number
  /** rt_settled_at is set: the score is final. */
  settled: boolean
}

/** A snapshot next to its outcome: what accuracy is computed from. */
export interface ScoredSnapshot extends ProjectionSnapshot, ProjectionOutcome {
  lead_days: number
}

export const LEAD_BUCKETS = ['release_week', '1_4_weeks', '1_3_months', '3_months_plus'] as const
export type LeadBucket = typeof LEAD_BUCKETS[number]

/** Same edges as the projection_accuracy view. */
export function leadBucket(leadDays: number): LeadBucket {
  if (leadDays < 7) return 'release_week'
  if (leadDays < 30) return '1_4_weeks'
  if (leadDays < 90) return '1_3_months'
  return '3_months_plus'
}

const DAY_MS = 86_400_000
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / DAY_MS)

/** Monday of `date`'s ISO week, as Postgres `date_trunc('week', ...)` gives it. */
export function isoWeek(date: string): string {
  const d = new Date(`${date.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  return d.toISOString().slice(0, 10)
}

/**
 * Joins snapshots to outcomes: only released movies with a Tomatometer, and
 * only snapshots made on or before release day (a later one is no forecast).
 */
export function scoreSnapshots(
  snapshots: readonly ProjectionSnapshot[],
  outcomes: ReadonlyMap<number, ProjectionOutcome>,
): ScoredSnapshot[] {
  const scored: ScoredSnapshot[] = []
  for (const snapshot of snapshots) {
    const outcome = outcomes.get(snapshot.tmdb_id)
    if (!outcome) continue
    const lead = daysBetween(snapshot.captured_on, outcome.release_date)
    if (lead < 0) continue
    scored.push({ ...snapshot, ...outcome, lead_days: lead })
  }
  return scored
}

export interface AccuracyStats {
  films: number
  /** Mean absolute error in RT points. */
  mae_rt: number
  /** The genre baseline alone, on the same films: what the model must beat. */
  baseline_mae_rt: number
  /** Mean of actual - projected: negative means projections ran high. */
  bias_rt: number
  /** Share of films whose score landed inside the 50% / 80% range. */
  cover50: number
  cover80: number
}

const round = (value: number, places = 1) => Math.round(value * 10 ** places) / 10 ** places
const mean = (values: readonly number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

/** Accuracy over one snapshot per film; null with no films. */
export function accuracyStats(rows: readonly ScoredSnapshot[]): AccuracyStats | null {
  if (rows.length === 0) return null
  const inside = (r: ScoredSnapshot, lo: number, hi: number) => r.actual_rt >= lo && r.actual_rt <= hi
  return {
    films: rows.length,
    mae_rt: round(mean(rows.map((r) => Math.abs(r.actual_rt - r.projected_rt)))),
    baseline_mae_rt: round(mean(rows.map((r) => Math.abs(r.actual_rt - r.baseline_rt)))),
    bias_rt: round(mean(rows.map((r) => r.actual_rt - r.projected_rt))),
    cover50: round(mean(rows.map((r) => (inside(r, r.range50_lo, r.range50_hi) ? 1 : 0))), 2),
    cover80: round(mean(rows.map((r) => (inside(r, r.range80_lo, r.range80_hi) ? 1 : 0))), 2),
  }
}

/**
 * One snapshot per film among `rows`: the one closest to release (the
 * freshest forecast that still meets the filter), ties to the later capture.
 */
function latestPerFilm(rows: readonly ScoredSnapshot[]): ScoredSnapshot[] {
  const byFilm = new Map<number, ScoredSnapshot>()
  for (const row of rows) {
    const current = byFilm.get(row.tmdb_id)
    if (!current || row.lead_days < current.lead_days) byFilm.set(row.tmdb_id, row)
  }
  return [...byFilm.values()]
}

/** A projection made at least this long before release is the headline: what a draft or a bid relies on. */
export const HEADLINE_MIN_LEAD_DAYS = 7

export interface AccuracySummary {
  /** Pre-review projections at least a week out, one per film (the latest). */
  headline: AccuracyStats | null
  /** Pre-review projections by lead time, one per film per bucket. */
  by_lead: Record<LeadBucket, AccuracyStats | null>
  /** Projections already updated with early reviews, one per film (the latest). */
  with_early_reviews: AccuracyStats | null
  /** Films whose outcome is final, of those counted anywhere above. */
  settled_films: number
}

export function summarizeAccuracy(rows: readonly ScoredSnapshot[]): AccuracySummary {
  const preReview = rows.filter((r) => !r.includes_early_reviews)
  const byLead = Object.fromEntries(
    LEAD_BUCKETS.map((bucket) => [bucket, accuracyStats(latestPerFilm(preReview.filter((r) => leadBucket(r.lead_days) === bucket)))]),
  ) as Record<LeadBucket, AccuracyStats | null>
  return {
    headline: accuracyStats(latestPerFilm(preReview.filter((r) => r.lead_days >= HEADLINE_MIN_LEAD_DAYS))),
    by_lead: byLead,
    with_early_reviews: accuracyStats(latestPerFilm(rows.filter((r) => r.includes_early_reviews))),
    settled_films: new Set(rows.filter((r) => r.settled).map((r) => r.tmdb_id)).size,
  }
}

// ---------------------------------------------------------------------------
// Drift
// ---------------------------------------------------------------------------

/** Films released within this many days make up the drift window. */
export const DRIFT_WINDOW_DAYS = 120
/** Fewer films than this is too noisy to alert on. */
export const DRIFT_MIN_FILMS = 10
/** Projections running this many points high or low on average is drift. */
export const DRIFT_MAX_BIAS_RT = 10
/** The 50% range should hold about half; outside this band it is miscalibrated. */
export const DRIFT_COVER50_BAND: readonly [number, number] = [0.3, 0.7]

/**
 * Why live accuracy over the drift window looks wrong, if it does. The test
 * is the headline (pre-review, a week or more out), over films released in
 * the last DRIFT_WINDOW_DAYS. Empty when it looks fine or there are too few
 * films to tell.
 */
export function accuracyDrift(rows: readonly ScoredSnapshot[], today: string): { stats: AccuracyStats | null; reasons: string[] } {
  const recent = rows.filter((r) => {
    const age = daysBetween(r.release_date, today)
    return age >= 0 && age <= DRIFT_WINDOW_DAYS
  })
  const stats = accuracyStats(latestPerFilm(recent.filter((r) => !r.includes_early_reviews && r.lead_days >= HEADLINE_MIN_LEAD_DAYS)))
  if (!stats || stats.films < DRIFT_MIN_FILMS) return { stats, reasons: [] }
  const reasons: string[] = []
  if (stats.mae_rt > stats.baseline_mae_rt) {
    reasons.push(`MAE ${stats.mae_rt} is worse than the genre baseline's ${stats.baseline_mae_rt}`)
  }
  if (Math.abs(stats.bias_rt) > DRIFT_MAX_BIAS_RT) {
    reasons.push(`projections run ${Math.abs(stats.bias_rt)} points ${stats.bias_rt < 0 ? 'high' : 'low'} on average`)
  }
  if (stats.cover50 < DRIFT_COVER50_BAND[0] || stats.cover50 > DRIFT_COVER50_BAND[1]) {
    reasons.push(`${Math.round(stats.cover50 * 100)}% of scores landed in the 50% range`)
  }
  return { stats, reasons }
}

// ---------------------------------------------------------------------------
// Early-review discount
// ---------------------------------------------------------------------------

export interface EarlyReviewPair {
  tmdb_id: number
  prior: BetaParams
  early: EarlyReviews
  actual_rt: number
}

/**
 * Early-versus-final pairs: per film, its first snapshot with early reviews
 * (the fewest reviews, so the most to learn about their weight) whose prior
 * was recorded, against a settled score only -- a provisional score is mostly
 * those same early reviews.
 */
export function earlyReviewPairs(rows: readonly ScoredSnapshot[]): EarlyReviewPair[] {
  const first = new Map<number, ScoredSnapshot>()
  for (const row of rows) {
    if (!row.includes_early_reviews || !row.settled) continue
    if (row.prior_alpha == null || row.prior_beta == null || row.early_rt_score == null || !row.early_rt_reviews) continue
    const current = first.get(row.tmdb_id)
    if (!current || row.captured_on < current.captured_on) first.set(row.tmdb_id, row)
  }
  return [...first.values()].map((r) => ({
    tmdb_id: r.tmdb_id,
    prior: { alpha: r.prior_alpha!, beta: r.prior_beta! },
    early: { score: r.early_rt_score!, reviews: r.early_rt_reviews! },
    actual_rt: r.actual_rt,
  }))
}

/** Below this many pairs a refitted discount is noise: report it, but say so. */
export const MIN_DISCOUNT_PAIRS = 30
export const DISCOUNT_GRID: readonly number[] = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.25, 1.5]

export interface DiscountFit {
  pairs: number
  current: number
  /** MAE of the posterior mean at the current discount; null without pairs. */
  current_mae_rt: number | null
  /** The grid discount with the lowest MAE; null without pairs. */
  best: number | null
  best_mae_rt: number | null
  /** pairs >= MIN_DISCOUNT_PAIRS: enough to act on. */
  sufficient: boolean
}

function discountMae(pairs: readonly EarlyReviewPair[], discount: number): number {
  return mean(pairs.map((p) => {
    const { alpha, beta } = updateBetaPrior(p.prior, p.early, discount)
    return Math.abs(p.actual_rt - (100 * alpha) / (alpha + beta))
  }))
}

/**
 * Which early-review weight would have landed closest to the final scores.
 * Report-only: the model keeps its discount until an owner decides to change
 * it, and never on fewer than MIN_DISCOUNT_PAIRS.
 */
export function fitEarlyReviewDiscount(pairs: readonly EarlyReviewPair[], current: number): DiscountFit {
  if (pairs.length === 0) {
    return { pairs: 0, current, current_mae_rt: null, best: null, best_mae_rt: null, sufficient: false }
  }
  let best = DISCOUNT_GRID[0]
  let bestMae = Infinity
  for (const discount of DISCOUNT_GRID) {
    const mae = discountMae(pairs, discount)
    if (mae < bestMae) {
      best = discount
      bestMae = mae
    }
  }
  return {
    pairs: pairs.length,
    current,
    current_mae_rt: round(discountMae(pairs, current), 2),
    best,
    best_mae_rt: round(bestMae, 2),
    sufficient: pairs.length >= MIN_DISCOUNT_PAIRS,
  }
}
