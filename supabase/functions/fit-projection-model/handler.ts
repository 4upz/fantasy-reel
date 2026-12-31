/**
 * Core logic for fit-projection-model, separate from index.ts so unit tests
 * can import it without triggering Deno.serve().
 *
 * Two jobs share this file. The fit (monthly):
 *   1. load the whole corpus (film_corpus + film_credits, paged);
 *   2. fit the model on settled films (`fitProjectionModel`: forward-chained
 *      calibration years for honest residuals, then a final fit on every row);
 *   3. store it as the next projection_models version and make it the only
 *      active one (`activate_projection_model`, one transaction);
 *   4. recompute movie_projections for projected movies (film_corpus at
 *      PROJECTED_PRIORITY or above): league movies whose score has not
 *      settled, and the rest until they release, skipping frozen rows.
 *
 * The refresh (daily) is step 4 alone, with the active model, so early
 * reviews and new track records reach the cache without waiting a month.
 *
 * Spends no MDBList or TMDb quota: everything it reads is already in the
 * corpus. The model itself is pure (`_shared/projection-model.ts`); this file
 * only loads rows and stores what it returns.
 */
import { chunks, LEAGUE_PRIORITY, PROJECTED_PRIORITY } from '../_shared/film-corpus-store.ts'
import { hasReleased } from '../_shared/utils.ts'
import { createLogger } from '../_shared/logger.ts'
import { loadCorpus, selectAll } from '../_shared/projection-corpus.ts'
import { buildCorpusIndex, type CorpusIndex, logitToRt } from '../_shared/projection-features.ts'
import { meanAbsoluteError, spearman } from '../_shared/projection-metrics.ts'
import {
  type ChainPrediction,
  fitProjectionModel,
  type ProjectionModel,
  trainingRows,
} from '../_shared/projection-model.ts'
import { activeModel, idsWhere, type ProjectionClient, type ProjectionError, projectFilms } from '../_shared/projection-run.ts'
import type { CorpusFilm } from '../_shared/projection-types.ts'

const log = createLogger('fit-projection-model')

/** Below this many settled films the fit is noise: skip, keep the current model. */
export const DEFAULT_MIN_TRAINING_ROWS = 500

/** Rows per movie_projections upsert. */
const UPSERT_CHUNK = 200

export interface FitConfig {
  /** ISO timestamp stamped as computed_at; injected so tests are deterministic. */
  now: string
  minTrainingRows?: number
  /**
   * Re-search each factor's shrinkage k (several times the CPU of a plain
   * refit). Off by default: the job starts from the active model's k, which
   * the backtest chose.
   */
  searchShrinkage?: boolean
}

export type FitResult =
  | { skipped: 'insufficient_training_rows'; training_rows: number; min_training_rows: number }
  | ({ model_version: number; training_rows: number; metrics: FitMetrics } & ProjectionRun)

/** Stored as projection_models.metrics: honest, forward-chained accuracy of this fit. */
export interface FitMetrics {
  training_rows: number
  first_year: number
  last_year: number
  calibration_years: number[]
  calibration_rows: number
  /** Forward-chained MAE in RT points. */
  mae_rt: number
  /** The genre baseline alone, on the same rows: what the model must beat. */
  baseline_mae_rt: number
  spearman: number
  shrinkage: ProjectionModel['regression']['shrinkage']
  lambda: number
  search_shrinkage: boolean
}

const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places

/** projection_models.metrics for one fit. Pure. */
export function fitMetrics(model: ProjectionModel, chain: readonly ChainPrediction[], searchShrinkage: boolean): FitMetrics {
  const actual = chain.map((p) => p.row.rt)
  const predicted = chain.map((p) => logitToRt(p.prediction.z))
  const baseline = chain.map((p) => logitToRt(p.prediction.baselineZ))
  const { rows, first_year, last_year, calibration_years } = model.training
  return {
    training_rows: rows,
    first_year,
    last_year,
    calibration_years,
    calibration_rows: chain.length,
    mae_rt: round(meanAbsoluteError(predicted, actual)),
    baseline_mae_rt: round(meanAbsoluteError(baseline, actual)),
    spearman: round(spearman(predicted, actual)),
    shrinkage: model.regression.shrinkage,
    lambda: model.regression.lambda,
    search_shrinkage: searchShrinkage,
  }
}

export async function runFitProjectionModel(client: ProjectionClient, config: FitConfig): Promise<FitResult> {
  const minTrainingRows = config.minTrainingRows ?? DEFAULT_MIN_TRAINING_ROWS
  const searchShrinkage = config.searchShrinkage ?? false

  const [{ films, credits }, active] = await Promise.all([loadCorpus(client), activeModel(client)])
  const index = buildCorpusIndex(films, credits)
  const rows = trainingRows(index, films)
  if (rows.length < minTrainingRows) {
    log.info('Not enough settled films to fit; keeping the current model', { training_rows: rows.length })
    return { skipped: 'insufficient_training_rows', training_rows: rows.length, min_training_rows: minTrainingRows }
  }

  // Start from the active model's shrinkage; an unreadable one refits from the defaults.
  const { model, chain } = fitProjectionModel(rows, { searchShrinkage, shrinkage: active?.model.regression.shrinkage })
  const metrics = fitMetrics(model, chain, searchShrinkage)

  const { data: version, error: activateError } = await client.rpc('activate_projection_model', {
    p_coefficients: model,
    p_metrics: metrics,
  })
  if (activateError || typeof version !== 'number') {
    throw new Error(`activate_projection_model failed: ${activateError?.message ?? 'no version returned'}`)
  }
  log.info('Projection model activated', { model_version: version, training_rows: rows.length, mae_rt: metrics.mae_rt })

  const projection = await projectMovies(client, model, version, index, films, config.now)
  return { model_version: version, training_rows: rows.length, metrics, ...projection }
}

export type RefreshResult =
  | { skipped: 'no_active_model' }
  | ({ model_version: number } & ProjectionRun)

/**
 * The daily refresh: re-project those movies with the active model, without
 * refitting it. The model changes monthly, but a film's inputs do not wait:
 * early reviews, newly expanded track records and moved release dates reach
 * its cached projection the same day. Spends no API quota.
 */
export async function runRefreshProjections(client: ProjectionClient, config: { now: string }): Promise<RefreshResult> {
  // The one-row model read first: without a model, the corpus is not worth loading.
  const active = await activeModel(client)
  if (!active) {
    log.info('No usable active projection model; nothing to refresh')
    return { skipped: 'no_active_model' }
  }
  const { films, credits } = await loadCorpus(client)
  const projection = await projectMovies(client, active.model, active.version, buildCorpusIndex(films, credits), films, config.now)
  return { model_version: active.version, ...projection }
}

export interface ProjectionRun {
  targets: number
  projected: number
  frozen_skipped: number
  failed: number
  errors: ProjectionError[]
}

/** Recomputes movie_projections for every projected movie still in play, skipping frozen rows. */
async function projectMovies(
  client: ProjectionClient,
  model: ProjectionModel,
  version: number,
  index: CorpusIndex,
  films: readonly CorpusFilm[],
  now: string,
): Promise<ProjectionRun> {
  // Still in play: a settled score is final, and outside a league nothing
  // after release day can use a projection.
  const today = now.slice(0, 10)
  const targetIds = (await selectAll(
    client,
    'film_corpus',
    'tmdb_id, priority, effective_release_date',
    ['tmdb_id'],
    (q) => q.gte('priority', PROJECTED_PRIORITY).is('rt_settled_at', null),
  ))
    .filter((r) => Number(r.priority) >= LEAGUE_PRIORITY || !hasReleased(r.effective_release_date as string | null, today))
    .map((r) => Number(r.tmdb_id))
  const filmsById = new Map(films.map((f) => [f.tmdb_id, f]))
  const targets = targetIds.map((id) => filmsById.get(id)).filter((f): f is CorpusFilm => f != null)

  // Frozen rows record what was projected before release; never rewrite them.
  const frozen = await idsWhere(
    targetIds,
    (chunk) => client.from('movie_projections').select('tmdb_id').in('tmdb_id', chunk).not('frozen_at', 'is', null),
    'tmdb_id',
  )
  const live = targets.filter((f) => !frozen.has(f.tmdb_id))
  const { rows: projectionRows, errors } = await projectFilms(client, model, version, index, live, now)

  let projected = 0
  for (const chunk of chunks(projectionRows, UPSERT_CHUNK)) {
    const { error } = await client.from('movie_projections').upsert(chunk as unknown as Record<string, unknown>[], {
      onConflict: 'tmdb_id',
    })
    if (error) errors.push({ stage: 'upsert', error: error.message })
    else projected += chunk.length
  }

  return {
    targets: targets.length,
    projected,
    frozen_skipped: targets.length - live.length,
    failed: live.length - projected,
    errors,
  }
}
