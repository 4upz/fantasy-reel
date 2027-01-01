/**
 * Turning corpus rows into movie_projections rows with the active model.
 * Shared by fit-projection-model (every projected movie, daily) and on-view
 * projection (`projection-on-demand.ts`, one movie), so both give a movie the
 * same projection from the same inputs.
 */
import { chunks } from './film-corpus-store.ts'
import { createLogger, serializeError } from './logger.ts'
import { type CorpusIndex, rawFeatures } from './projection-features.ts'
import {
  type BetaParams,
  deserializeProjectionModel,
  type MovieProjectionRow,
  projectFilm,
  projectionBetaPrior,
  type ProjectionModel,
  toProjectionRow,
} from './projection-model.ts'
import { type CorpusCredit, type CorpusFilm, isLeadCredit } from './projection-types.ts'

const log = createLogger('projection-run')

type DbError = { message: string } | null
export type Rows = { data: unknown[] | null; error: DbError }

/** The select builder methods projecting uses; a real PostgREST builder has them all. */
export interface ProjectionQuery extends PromiseLike<Rows> {
  eq(column: string, value: unknown): ProjectionQuery
  gte(column: string, value: unknown): ProjectionQuery
  in(column: string, values: unknown[]): ProjectionQuery
  is(column: string, value: null): ProjectionQuery
  not(column: string, op: 'is', value: null): ProjectionQuery
  order(column: string): ProjectionQuery
  range(from: number, to: number): PromiseLike<Rows>
  maybeSingle(): PromiseLike<{ data: unknown; error: DbError }>
}

/**
 * Structural client slice so this module needs no esm.sh type import; it is a
 * `CorpusClient` too. Pass a real SupabaseClient through `asProjectionClient`
 * (supabase-js's generic builders trip TS2589 against a narrow type).
 */
export interface ProjectionClient {
  from(table: string): {
    select(columns: string): ProjectionQuery
    upsert(
      rows: Record<string, unknown>[],
      options: { onConflict: string; ignoreDuplicates?: boolean },
    ): PromiseLike<{ error: DbError }>
  }
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: DbError }>
}

export function asProjectionClient(client: { from: unknown; rpc: unknown }): ProjectionClient {
  return client as unknown as ProjectionClient
}

export interface ProjectionError {
  stage: string
  id?: number
  error: unknown
}

/** The active model and its version; null when there is none or it is unreadable. */
export async function activeModel(client: ProjectionClient): Promise<{ version: number; model: ProjectionModel } | null> {
  const { data, error } = await client.from('projection_models').select('version, coefficients').eq('is_active', true).maybeSingle()
  if (error || !data) return null
  const row = data as { version: unknown; coefficients: unknown }
  try {
    return { version: Number(row.version), model: deserializeProjectionModel(row.coefficients) }
  } catch (err) {
    // A model fitted for an older feature set.
    log.warn('Active projection model unreadable', { error: serializeError(err) })
    return null
  }
}

/** The `column` values `query` returns for `ids`, queried in URL-safe chunks. */
export async function idsWhere(
  ids: readonly number[],
  query: (chunk: number[]) => PromiseLike<Rows>,
  column: string,
): Promise<Set<number>> {
  const found = new Set<number>()
  for (const chunk of chunks(ids)) {
    const { data, error } = await query(chunk)
    if (error) throw new Error(error.message)
    for (const row of (data ?? []) as Record<string, unknown>[]) found.add(Number(row[column]))
  }
  return found
}

/**
 * Whether a film's projection is still waiting on ingestion: one of its
 * director / writers / top-3 cast has not had their prior films seeded yet, or
 * its franchise's parts have not. Pure.
 *
 * Credits store more cast than ingestion ever expands, so only lead credits
 * count; counting the rest flagged every league film partial for good.
 */
export function isPartial(
  film: CorpusFilm,
  credits: readonly CorpusCredit[],
  unexpandedPeople: ReadonlySet<number>,
  unexpandedCollections: ReadonlySet<number>,
): boolean {
  if (film.collection_id != null && unexpandedCollections.has(film.collection_id)) return true
  return credits.some((c) => isLeadCredit(c) && unexpandedPeople.has(c.tmdb_person_id))
}

/** An early Tomatometer the projection should be updated with, if the row has one. */
function earlyReviews(film: CorpusFilm) {
  return film.rt_critic != null && film.rt_critic_votes != null && film.rt_critic_votes > 0
    ? { score: film.rt_critic, reviews: film.rt_critic_votes }
    : null
}

/**
 * Projects `films` with `model`: the movie_projections rows, not yet stored,
 * plus the Beta prior of each film whose projection includes early reviews
 * (for snapshots). A film that cannot be projected is an error entry, never a
 * throw.
 */
export async function projectFilms(
  client: ProjectionClient,
  model: ProjectionModel,
  version: number,
  index: CorpusIndex,
  films: readonly CorpusFilm[],
  now: string,
): Promise<{ rows: MovieProjectionRow[]; errors: ProjectionError[]; priors: Map<number, BetaParams> }> {
  const creditsOf = (film: CorpusFilm) => index.creditsByFilm.get(film.tmdb_id) ?? []
  const personIds = [...new Set(films.flatMap((f) => creditsOf(f).filter(isLeadCredit).map((c) => c.tmdb_person_id)))]
  const collectionIds = [...new Set(films.map((f) => f.collection_id).filter((id): id is number => id != null))]
  const [unexpandedPeople, unexpandedCollections] = await Promise.all([
    idsWhere(
      personIds,
      (chunk) =>
        client.from('film_people').select('tmdb_person_id').in('tmdb_person_id', chunk).is('credits_fetched_at', null),
      'tmdb_person_id',
    ),
    idsWhere(
      collectionIds,
      (chunk) =>
        client.from('film_collections').select('collection_id').in('collection_id', chunk).is('parts_fetched_at', null),
      'collection_id',
    ),
  ])

  const errors: ProjectionError[] = []
  const rows: MovieProjectionRow[] = []
  const priors = new Map<number, BetaParams>()
  for (const film of films) {
    try {
      const raw = rawFeatures(index, film)
      const result = projectFilm(model, raw, {
        early: earlyReviews(film),
        partial: isPartial(film, creditsOf(film), unexpandedPeople, unexpandedCollections),
        computedAt: now,
      })
      rows.push(toProjectionRow(result, version))
      if (result.includes_early_reviews) priors.set(film.tmdb_id, projectionBetaPrior(model, raw))
    } catch (err) {
      errors.push({ stage: 'project', id: film.tmdb_id, error: serializeError(err) })
    }
  }
  return { rows, errors, priors }
}
