/**
 * Shared in-memory mock Supabase client for unit-testing the scheduled
 * notification Edge Functions (release-day-announcements,
 * weekly-releases-digest, sync-release-dates, send-announcement,
 * bid-cutoff-announcement) and ingest-film-corpus.
 *
 * Not a test file itself (no `.test.ts` suffix), so `deno task test:unit`
 * does not execute it directly -- it's imported by the test files that do.
 *
 * Filters (`eq`/`neq`/`is`/`not is null`/`in`/`gt`/`lt`/`gte`/`lte`) actually filter the seeded
 * rows, so tests can assert on realistic query results (e.g. per-league
 * discord channel filtering, notification-log dedup across two handler calls)
 * instead of returning one canned response regardless of arguments.
 *
 * `options.unique` reproduces Postgres unique-constraint rejections (error code
 * 23505) so idempotency guards that rely on the insert failing can be tested,
 * rather than only the happy path where the row simply is not there yet.
 *
 * `update(...)` accumulates filters and reports the affected rows through
 * `.select()`, so a compare-and-swap can be tested end to end -- including the
 * losing side, which sees no row back. `upsert(...)` merges on `onConflict`
 * (or `options.unique`) columns and honours `ignoreDuplicates`; `delete()`
 * takes `eq`/`in` filters. `options.users` backs
 * `auth.admin.getUserById` for the email lookups that cannot go through
 * PostgREST.
 */

// deno-lint-ignore no-explicit-any
export type Row = Record<string, any>

export interface MockDb {
  [table: string]: Row[]
}

interface QueryResult {
  data: Row[]
  error: { message: string } | null
  count: number
}

function applyEq(rows: Row[], col: string, val: unknown): Row[] {
  return rows.filter((r) => r[col] === val)
}

// A column a fixture never set is NULL to Postgres, so `.is(col, null)`
// matches it too.
function applyIs(rows: Row[], col: string, val: unknown): Row[] {
  return rows.filter((r) => (val === null ? r[col] == null : r[col] === val))
}

function applyIn(rows: Row[], col: string, vals: unknown[]): Row[] {
  return rows.filter((r) => vals.includes(r[col]))
}

function chain(rows: Row[]) {
  const result: QueryResult & Record<string, unknown> = {
    data: rows,
    error: null,
    count: rows.length,
    eq: (col: string, val: unknown) => chain(applyEq(rows, col, val)),
    is: (col: string, val: unknown) => chain(applyIs(rows, col, val)),
    in: (col: string, vals: unknown[]) => chain(applyIn(rows, col, vals)),
    gt: (col: string, val: string | number) => chain(rows.filter((r) => r[col] > val)),
    // Guarded against null explicitly: `null < 'anything'` is true in JS but
    // NULL never satisfies a comparison in Postgres.
    lt: (col: string, val: string | number) => chain(rows.filter((r) => r[col] != null && r[col] < val)),
    gte: (col: string, val: string | number) => chain(rows.filter((r) => r[col] >= val)),
    lte: (col: string, val: string | number) => chain(rows.filter((r) => r[col] <= val)),
    neq: (col: string, val: unknown) => chain(rows.filter((r) => r[col] !== val)),
    not: (col: string, op: string, val: unknown) => {
      if (op === 'is' && val === null) return chain(rows.filter((r) => r[col] != null))
      throw new Error(`mock not() supports only ('col', 'is', null); got ${op}`)
    },
    order: () => chain(rows),
    limit: (n: number) => chain(rows.slice(0, n)),
    range: (from: number, to: number) => chain(rows.slice(from, to + 1)),
    single: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
    maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
  }
  return result
}

/**
 * An `update(...)` in progress: filters accumulate, and the patch is applied
 * once at the end -- when the builder is awaited, or when `.select()` asks for
 * the affected rows back.
 *
 * Deferring the write is what lets a check-and-set
 * (`.eq('id', x).eq('status', 'active').select().maybeSingle()`) behave the way
 * Postgres does: the second filter narrows the same statement rather than
 * running a second update. `.select()` returning no row is how a caller learns
 * its compare-and-swap lost.
 */
type UpdateFilter = ['eq', string, unknown] | ['in', string, unknown[]] | ['is', string, unknown] | ['lt', string, number | string]

function applyUpdateFilter(rows: Row[], [op, col, val]: UpdateFilter): Row[] {
  if (op === 'eq') return applyEq(rows, col, val)
  if (op === 'in') return applyIn(rows, col, val as unknown[])
  if (op === 'lt') return rows.filter((r) => r[col] != null && r[col] < (val as number | string))
  return applyIs(rows, col, val)
}

function updateChain(rows: Row[], patch: Row, filters: UpdateFilter[]) {
  const apply = (): Row[] => {
    const matched = filters.reduce(applyUpdateFilter, rows)
    for (const row of matched) Object.assign(row, patch)
    return matched
  }

  return {
    eq: (col: string, val: unknown) => updateChain(rows, patch, [...filters, ['eq', col, val]]),
    in: (col: string, vals: unknown[]) => updateChain(rows, patch, [...filters, ['in', col, vals]]),
    is: (col: string, val: unknown) => updateChain(rows, patch, [...filters, ['is', col, val]]),
    lt: (col: string, val: number | string) => updateChain(rows, patch, [...filters, ['lt', col, val]]),
    select: (_cols?: string) => {
      const matched = apply()
      return {
        single: () =>
          Promise.resolve(
            matched.length > 0
              ? { data: matched[0], error: null }
              : { data: null, error: { code: 'PGRST116', message: 'no rows returned' } }
          ),
        maybeSingle: () => Promise.resolve({ data: matched[0] ?? null, error: null }),
        // Awaiting `.select()` without a row modifier yields every affected
        // row, which is how callers count what an update actually touched.
        then: (
          resolve: (value: { data: Row[]; error: null }) => unknown,
          reject?: (reason: unknown) => unknown
        ) => Promise.resolve({ data: matched, error: null }).then(resolve, reject),
      }
    },
    // Thenable so `await client.from(t).update(p).eq(c, v)` still resolves the
    // way it did before `.select()` existed here.
    then: (
      resolve: (value: { data: null; error: null }) => unknown,
      reject?: (reason: unknown) => unknown
    ) => {
      apply()
      return Promise.resolve({ data: null, error: null }).then(resolve, reject)
    },
  }
}

export interface FetchCall {
  url: string
  body: Record<string, unknown>
}

/**
 * Records every request made through `globalThis.fetch` and answers it,
 * returning the recorded calls and a restore function.
 *
 * Stubs the global rather than an injected fetchImpl because
 * sendDiscordNotification's webhook POST always goes through the real global
 * fetch -- without this, the Discord branch of every handler would hit the
 * network. `respond` handles URLs a test cares about (e.g. TMDb); anything it
 * returns undefined for answers 204, like a successful webhook delivery.
 */
export function stubFetch(respond?: (url: string) => Response | undefined): {
  calls: FetchCall[]
  restore: () => void
} {
  const calls: FetchCall[] = []
  const originalFetch = globalThis.fetch

  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    calls.push({ url, body: init?.body ? JSON.parse(init.body as string) : {} })
    return Promise.resolve(respond?.(url) ?? new Response(null, { status: 204 }))
  }) as typeof fetch

  return {
    calls,
    restore: () => {
      globalThis.fetch = originalFetch
    },
  }
}

export interface MockClientOptions {
  /**
   * Values (or factories) returned by `client.rpc(name)`. A factory receives the
   * call's arguments, so a test can vary the answer per league.
   */
  rpc?: Record<string, unknown | ((args?: Row) => unknown)>
  /** Columns forming a unique key per table, e.g. `{ foo: ['a', 'b'] }`. */
  unique?: Record<string, string[]>
  /** Auth users by id, for `auth.admin.getUserById` (email lookups). */
  users?: Record<string, { email?: string }>
}

/** Creates a mock Supabase client backed by `db`, mutated in place by inserts/updates. */
export function createMockDbClient(db: MockDb, options: MockClientOptions = {}) {
  return {
    rpc(name: string, args?: Row) {
      const entry = options.rpc?.[name]
      const value = typeof entry === 'function' ? (entry as (a?: Row) => unknown)(args) : entry
      return Promise.resolve({ data: value ?? null, error: null })
    },
    from(table: string) {
      // Notification fixtures seed the acquisition tables. Expose the flat,
      // active-only view the production roster queries now read; recompute on
      // each select so a test's drop or pickup is reflected in the next read.
      if (table === 'team_holdings' && !db.team_holdings) {
        return {
          select: () => chain([...(db.draft_picks ?? []), ...(db.pickups ?? [])]
            .filter((row) => row.dropped_at == null)
            .map((row) => ({
              movie_id: row.movie_id,
              league_id: row.league_id,
              team_name: row.teams?.name ?? null,
            }))),
        }
      }
      if (!db[table]) db[table] = []
      return {
        select: (_cols?: string, _opts?: { count?: string; head?: boolean }) => chain(db[table]),
        insert: (rowsToInsert: Row | Row[]) => {
          const arr = Array.isArray(rowsToInsert) ? rowsToInsert : [rowsToInsert]
          const uniqueCols = options.unique?.[table]
          if (uniqueCols) {
            const clash = arr.some((candidate) =>
              db[table].some((existing) => uniqueCols.every((col) => existing[col] === candidate[col]))
            )
            if (clash) {
              return Promise.resolve({
                data: null,
                error: {
                  code: '23505',
                  message: `duplicate key value violates unique constraint on ${table}`,
                },
              })
            }
          }
          db[table].push(...arr)
          return Promise.resolve({ data: arr, error: null })
        },
        upsert: (rowsToUpsert: Row | Row[], opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}) => {
          const arr = Array.isArray(rowsToUpsert) ? rowsToUpsert : [rowsToUpsert]
          const keyCols = opts.onConflict?.split(',').map((c) => c.trim()) ?? options.unique?.[table]
          if (!keyCols) throw new Error(`mock upsert on ${table} needs onConflict or options.unique`)
          // Like PostgREST, `.select()` returns only the rows the statement
          // wrote: with ignoreDuplicates, an existing row is not one of them.
          const written: Row[] = []
          for (const candidate of arr) {
            const existing = db[table].find((row) => keyCols.every((col) => row[col] === candidate[col]))
            if (!existing) {
              const row = { ...candidate }
              db[table].push(row)
              written.push(row)
            } else if (!opts.ignoreDuplicates) {
              written.push(Object.assign(existing, candidate))
            }
          }
          const result = Promise.resolve({ data: written, error: null })
          return Object.assign(result, { select: (_cols?: string) => result })
        },
        delete: () => {
          const filters: UpdateFilter[] = []
          const builder = {
            eq: (col: string, val: unknown) => (filters.push(['eq', col, val]), builder),
            in: (col: string, vals: unknown[]) => (filters.push(['in', col, vals]), builder),
            then: (resolve: (value: { data: null; error: null }) => unknown, reject?: (reason: unknown) => unknown) => {
              const doomed = new Set(filters.reduce(applyUpdateFilter, db[table]))
              db[table] = db[table].filter((row) => !doomed.has(row))
              return Promise.resolve({ data: null, error: null }).then(resolve, reject)
            },
          }
          return builder
        },
        update: (patch: Row) => updateChain(db[table], patch, []),
      }
    },
    auth: {
      admin: {
        /**
         * `auth.users` is not reachable through PostgREST, so email lookups go
         * through the admin API. Seeded from `options.users`; an unknown id
         * answers with no user, the way a deleted account would.
         */
        getUserById: (userId: string) =>
          Promise.resolve({
            data: { user: options.users?.[userId] ? { id: userId, ...options.users[userId] } : null },
            error: null,
          }),
      },
    },
    // deno-lint-ignore no-explicit-any
  } as any
}
