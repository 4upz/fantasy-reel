/**
 * Reads the projection model's inputs (`film_corpus` / `film_credits`) out of
 * Supabase or an export, as `CorpusFilm` / `CorpusCredit`.
 *
 * Shared by the fit-projection-model cron and scripts/backtest-projections.ts
 * so the model is fitted and backtested on identically shaped rows. Service
 * role only: both tables have no client policies.
 */

import type { CorpusCredit, CorpusFilm } from './projection-types.ts'

/** The `film_corpus` columns `CorpusFilm` maps. */
export const FILM_COLUMNS = [
  'tmdb_id',
  'title',
  'release_date',
  'us_wide_date',
  'us_limited_date',
  'us_digital_date',
  'effective_release_date',
  'us_release_type',
  'collection_id',
  'genre_ids',
  'company_ids',
  'label_id',
  'festival_premiere',
  'keyword_flags',
  'original_language',
  'budget',
  'runtime',
  'certification',
  'rt_critic',
  'rt_critic_votes',
  'rt_settled_at',
] as const

export const CREDIT_COLUMNS = 'tmdb_id,tmdb_person_id,role,billing'
const CREDIT_KEY = ['tmdb_id', 'tmdb_person_id', 'role']

const toNumber = (v: unknown) => (v == null || v === '' ? null : Number(v))
const toText = (v: unknown) => (v == null ? null : String(v))
const toList = <T>(v: unknown, map: (x: unknown) => T): T[] => (Array.isArray(v) ? v.map(map) : [])

/** Coerces an exported or selected row to `CorpusFilm`, tolerating missing optional columns. */
export function normalizeFilm(row: Record<string, unknown>): CorpusFilm {
  return {
    tmdb_id: Number(row.tmdb_id),
    title: String(row.title ?? ''),
    release_date: toText(row.release_date),
    us_wide_date: toText(row.us_wide_date),
    us_limited_date: toText(row.us_limited_date),
    // Optional on CorpusFilm: carried only when the source has the column.
    ...('us_digital_date' in row && { us_digital_date: toText(row.us_digital_date) }),
    ...('effective_release_date' in row && { effective_release_date: toText(row.effective_release_date) }),
    us_release_type: toNumber(row.us_release_type),
    collection_id: toNumber(row.collection_id),
    genre_ids: toList(row.genre_ids, Number),
    company_ids: toList(row.company_ids, Number),
    label_id: toText(row.label_id),
    festival_premiere: toText(row.festival_premiere),
    keyword_flags: toList(row.keyword_flags, String),
    original_language: toText(row.original_language),
    budget: toNumber(row.budget),
    runtime: toNumber(row.runtime),
    certification: toText(row.certification),
    rt_critic: toNumber(row.rt_critic),
    rt_critic_votes: toNumber(row.rt_critic_votes),
    rt_settled_at: toText(row.rt_settled_at),
  }
}

export function normalizeCredit(row: Record<string, unknown>): CorpusCredit {
  const role = String(row.role)
  if (role !== 'director' && role !== 'writer' && role !== 'cast') throw new Error(`unknown credit role: ${role}`)
  return {
    tmdb_id: Number(row.tmdb_id),
    tmdb_person_id: Number(row.tmdb_person_id),
    role,
    billing: toNumber(row.billing),
  }
}

type PageResult = { data: unknown[] | null; error: { message: string } | null }

/** A select that can be filtered, ordered and paged; what `selectAll` drives. */
export interface PagedQuery {
  gte(column: string, value: unknown): PagedQuery
  in(column: string, values: unknown[]): PagedQuery
  not(column: string, op: 'is', value: null): PagedQuery
  is(column: string, value: null): PagedQuery
  order(column: string): PagedQuery
  range(from: number, to: number): PromiseLike<PageResult>
}

/**
 * Structural client slice so this module needs no esm.sh type import. A real
 * SupabaseClient satisfies it at runtime; pass it through `asCorpusClient`
 * (supabase-js's generic builders trip TS2589 against a narrow type).
 */
export interface CorpusClient {
  from(table: string): { select(columns: string): PagedQuery }
}

export function asCorpusClient(client: { from: unknown }): CorpusClient {
  return client as unknown as CorpusClient
}

/** PostgREST's max_rows: a page shorter than this is the last. */
export const PAGE_SIZE = 1000
/** Pages read at once: one at a time, 120+ pages of credits took ten seconds. */
const PAGE_CONCURRENCY = 6

/**
 * Every row of a select, a page at a time. `order` must form a unique key, or
 * rows can repeat or vanish across page boundaries. `build` narrows the
 * select (filters) before ordering and paging.
 */
export async function selectAll(
  client: CorpusClient,
  table: string,
  columns: string,
  order: readonly string[],
  build: (query: PagedQuery) => PagedQuery = (query) => query,
): Promise<Record<string, unknown>[]> {
  const readPage = async (from: number): Promise<Record<string, unknown>[]> => {
    let query = build(client.from(table).select(columns))
    for (const column of order) query = query.order(column)
    const { data, error } = await query.range(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(`${table}: ${error.message}`)
    return (data ?? []) as Record<string, unknown>[]
  }
  const rows = await readPage(0)
  if (rows.length < PAGE_SIZE) return rows
  for (let from = PAGE_SIZE;; from += PAGE_CONCURRENCY * PAGE_SIZE) {
    const pages = await Promise.all(Array.from({ length: PAGE_CONCURRENCY }, (_, i) => readPage(from + i * PAGE_SIZE)))
    for (const page of pages) rows.push(...page)
    if (pages.some((page) => page.length < PAGE_SIZE)) return rows
  }
}

/** The whole corpus: every film and credit, paged. */
export async function loadCorpus(client: CorpusClient): Promise<{ films: CorpusFilm[]; credits: CorpusCredit[] }> {
  const [films, credits] = await Promise.all([
    selectAll(client, 'film_corpus', FILM_COLUMNS.join(','), ['tmdb_id']),
    selectAll(client, 'film_credits', CREDIT_COLUMNS, CREDIT_KEY),
  ])
  return { films: films.map(normalizeFilm), credits: credits.map(normalizeCredit) }
}

/** Scored films kept between calls, so opening several movies loads them once. */
export interface HistoryCache {
  /** In flight or done, so movies opened at the same moment share one load. */
  films: Promise<CorpusFilm[]> | null
  loadedAt: number
}
export const newHistoryCache = (): HistoryCache => ({ films: null, loadedAt: 0 })
const HISTORY_TTL_MS = 10 * 60 * 1000

/** Every film with a Tomatometer, from `cache` when recent. */
export function loadScoredFilms(client: CorpusClient, cache: HistoryCache, now: number): Promise<CorpusFilm[]> {
  if (cache.films && now - cache.loadedAt < HISTORY_TTL_MS) return cache.films
  const films = selectAll(client, 'film_corpus', FILM_COLUMNS.join(','), ['tmdb_id'], (q) => q.not('rt_critic', 'is', null))
    .then((rows) => rows.map(normalizeFilm))
  cache.films = films
  cache.loadedAt = now
  // A failed load is not an answer: the next caller tries again.
  films.catch(() => {
    if (cache.films === films) cache.films = null
  })
  return films
}

/**
 * Only the corpus rows that can affect `targets`' features: every scored film
 * (genre baselines and distributor records), the other entries of the
 * targets' franchises, and the credits of the people behind the targets.
 * `rawFeatures` gives the same answer from this as from `loadCorpus`, without
 * reading the whole credits table (most of what makes the daily job slow).
 */
export async function loadCorpusFor(
  client: CorpusClient,
  targets: readonly CorpusFilm[],
  cache: HistoryCache = newHistoryCache(),
  now: number = Date.now(),
): Promise<{ films: CorpusFilm[]; credits: CorpusCredit[] }> {
  const films = FILM_COLUMNS.join(',')
  const targetIds = targets.map((f) => f.tmdb_id)
  const collections = [...new Set(targets.map((f) => f.collection_id).filter((id): id is number => id != null))]

  const [scored, franchise, own] = await Promise.all([
    loadScoredFilms(client, cache, now),
    collections.length > 0
      ? selectAll(client, 'film_corpus', films, ['tmdb_id'], (q) => q.in('collection_id', collections))
      : Promise.resolve([]),
    selectAll(client, 'film_credits', CREDIT_COLUMNS, CREDIT_KEY, (q) => q.in('tmdb_id', targetIds)),
  ])
  const people = [...new Set(own.map((c) => Number(c.tmdb_person_id)))]
  const history = people.length > 0
    ? await selectAll(client, 'film_credits', CREDIT_COLUMNS, CREDIT_KEY, (q) => q.in('tmdb_person_id', people))
    : []

  const byId = new Map(scored.map((f) => [f.tmdb_id, f]))
  for (const film of franchise.map(normalizeFilm)) byId.set(film.tmdb_id, film)
  for (const film of targets) byId.set(film.tmdb_id, film)
  // The targets' own credits are part of their people's history.
  return { films: [...byId.values()], credits: history.map(normalizeCredit) }
}
