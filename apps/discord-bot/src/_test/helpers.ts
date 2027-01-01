import { vi, type Mock } from 'vitest'
import { getSupabase } from '../supabase.js'

/**
 * Test harness for bot commands: a fake interaction object and a chainable
 * Supabase mock. Both are intentionally loose (`any`-heavy) since they only
 * need to satisfy the subset of the real APIs our commands call.
 */

export interface TableResponse {
  data?: unknown
  error?: unknown
  count?: number | null
}

export interface MockSupabaseConfig {
  tables?: Record<string, TableResponse>
  rpc?: Record<string, TableResponse>
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createQueryBuilder(response: TableResponse): any {
  const result = {
    data: response.data ?? null,
    error: response.error ?? null,
    count: response.count ?? null,
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const builder: any = {
    select: vi.fn(() => builder),
    update: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    neq: vi.fn(() => builder),
    is: vi.fn(() => builder),
    not: vi.fn(() => builder),
    in: vi.fn(() => builder),
    gte: vi.fn(() => builder),
    lte: vi.fn(() => builder),
    ilike: vi.fn(() => builder),
    order: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    returns: vi.fn(() => builder),
    maybeSingle: vi.fn(() => Promise.resolve({ data: result.data, error: result.error })),
    single: vi.fn(() => Promise.resolve({ data: result.data, error: result.error })),
    then: (
      resolve: (value: typeof result) => unknown,
      reject?: (reason: unknown) => unknown
    ) => Promise.resolve(result).then(resolve, reject),
  }

  return builder
}

export function createMockSupabaseClient(config: MockSupabaseConfig = {}) {
  const tables = config.tables || {}
  const rpc = config.rpc || {}
  // Every builder created per table, in call order -- lets tests assert which
  // filters (.eq/.is/etc.) a specific query actually applied.
  const buildersByTable: Record<string, ReturnType<typeof createQueryBuilder>[]> = {}

  const from = vi.fn((table: string) => {
    const builder = createQueryBuilder(tables[table] || { data: null, error: null })
    ;(buildersByTable[table] ||= []).push(builder)
    return builder
  })

  return {
    from,
    rpc: vi.fn((fnName: string) => {
      const resp = rpc[fnName] || { data: null, error: null }
      return Promise.resolve({ data: resp.data ?? null, error: resp.error ?? null })
    }),
    /** The Nth (default: first) query builder created for `.from(table)`. */
    getBuilder(table: string, callIndex = 0) {
      return buildersByTable[table]?.[callIndex]
    },
  }
}

/**
 * Builds a mock client and points `getSupabase` at it. The test file must
 * still declare `vi.mock('../supabase.js', () => ({ getSupabase: vi.fn() }))`
 * itself -- vi.mock only applies to the file that calls it.
 */
export function mockSupabase(config: MockSupabaseConfig = {}) {
  const client = createMockSupabaseClient(config)
  ;(getSupabase as unknown as Mock).mockReturnValue(client)
  return client
}

/**
 * Makes the Nth (1-based) query against `table` fail on `.eq(...)`, for
 * testing how a command reports a failed write. Later queries against the
 * same table are unaffected.
 */
export function failNthQuery(
  client: ReturnType<typeof mockSupabase>,
  table: string,
  n: number,
  error: unknown = { message: 'db down' }
): void {
  let calls = 0
  const originalFrom = client.from
  client.from = vi.fn((requested: string) => {
    const builder = originalFrom(requested)
    if (requested === table && ++calls === n) {
      builder.eq = vi.fn(() => Promise.resolve({ error }))
    }
    return builder
  })
}

export interface MockRole {
  id: string
  name?: string
}

export interface InteractionOverrides {
  channelId?: string
  guildId?: string
  userId?: string
  stringOptions?: Record<string, string | null>
  roleOptions?: Record<string, MockRole | null>
  focused?: string
  /** Whether `memberPermissions.has(...)` reports Manage Server. */
  hasManageGuild?: boolean
  /** Role IDs the invoking member has, for bot-admin-role checks. */
  memberRoleIds?: string[]
}

export function makeInteraction(overrides: InteractionOverrides = {}) {
  const stringOptions = overrides.stringOptions || {}
  const roleOptions = overrides.roleOptions || {}

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const interaction: any = {
    channelId: overrides.channelId ?? 'channel-1',
    guildId: overrides.guildId ?? 'guild-1',
    user: { id: overrides.userId ?? 'discord-user-1' },
    member: { roles: overrides.memberRoleIds ?? [] },
    memberPermissions: { has: vi.fn(() => overrides.hasManageGuild ?? false) },
    replied: false,
    deferred: false,
    deferReply: vi.fn().mockResolvedValue(undefined),
    editReply: vi.fn().mockResolvedValue(undefined),
    reply: vi.fn().mockResolvedValue(undefined),
    followUp: vi.fn().mockResolvedValue(undefined),
    respond: vi.fn().mockResolvedValue(undefined),
    options: {
      getString: vi.fn((name: string, required?: boolean) => {
        const value = stringOptions[name]
        if (value === undefined) return required ? '' : null
        return value
      }),
      getRole: vi.fn((name: string) => roleOptions[name] ?? null),
      getFocused: vi.fn(() => overrides.focused ?? ''),
    },
  }

  return interaction
}

/**
 * Stubs `fetch` with one JSON body per Edge Function, routed by the URL's
 * function name. A function with no body answers 404. Returns the mock so a
 * test can read the request bodies it was sent.
 */
export function stubEdgeFunctions(bodies: Record<string, unknown>): Mock {
  const fetchMock = vi.fn((url: string) => {
    const name = String(url).split('/functions/v1/')[1]
    const body = bodies[name]
    return Promise.resolve(
      body === undefined
        ? { ok: false, status: 404, json: () => Promise.resolve({}) }
        : { ok: true, status: 200, json: () => Promise.resolve(body) }
    )
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** The parsed JSON body of each call `fetchMock` made to one Edge Function. */
export function edgeFunctionBodies(fetchMock: Mock, name: string): unknown[] {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith(`/functions/v1/${name}`))
    .map(([, init]) => JSON.parse((init as { body: string }).body))
}

/** A get-movie-projections projection with sensible defaults (a tight 66-79% range). */
export function makeProjection(tmdbId: number, overrides: Record<string, unknown> = {}) {
  return {
    tmdb_id: tmdbId,
    projected_rt: 72.4,
    range50: [66, 79],
    low_confidence: false,
    insufficient_history: false,
    expected_points: 11.2,
    early_rt: null,
    ...overrides,
  }
}
