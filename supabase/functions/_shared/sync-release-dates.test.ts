/**
 * Unit tests for sync-release-dates Edge Function logic.
 *
 * Drives runSyncReleaseDates() directly with a mock Supabase client
 * (see _mock-client.ts) and a globally-mocked fetch covering both the TMDb
 * lookup and the real sendDiscordNotification webhook call. No running
 * Supabase or Edge Function runtime required.
 *
 * Run with: deno task test:unit
 */
import { assert, assertEquals, assertRejects } from '@std/assert'
import { runSyncReleaseDates, type SyncReleaseDatesResult } from '../sync-release-dates/handler.ts'
import { createMockDbClient, stubFetch, type MockDb, type Row } from './_mock-client.ts'
import { startJobRun } from './job-runs.ts'

const LEAGUE_ID = 'league-1'
const MOVIE_ID = 'movie-1'
const TMDB_ID = 550
const TMDB_TOKEN = 'test-tmdb-token'

const today = new Date().toISOString().split('T')[0]

function baseDb(): MockDb {
  return {
    movies: [
      { id: MOVIE_ID, tmdb_id: TMDB_ID, title: 'Fight Club', release_date: today, poster_url: null },
    ],
    draft_picks: [
      { movie_id: MOVIE_ID, league_id: LEAGUE_ID, dropped_at: null, teams: { name: 'Team A' } },
    ],
    pickups: [],
    discord_channels: [
      {
        id: 'ch-1',
        league_id: LEAGUE_ID,
        webhook_url: 'https://discord.com/api/webhooks/1/token1',
        thread_id: null,
        bid_alert_role_id: null,
        enabled: true,
        notify_drafts: true,
        notify_bids: true,
        notify_trades: true,
        notify_scores: true,
        notify_weekly_digest: true,
        notify_movie_news: true,
        consecutive_failures: 0,
      },
    ],
    leagues: [{ id: LEAGUE_ID, name: 'The League', status: 'active' }],
  }
}

/**
 * Answers TMDb movie lookups with `releaseDate`, or a 404 when it is null.
 * Everything else (the Discord webhook) falls through to stubFetch's 204.
 */
function tmdbResponder(releaseDate: string | null, posterPath: string | null = null): (url: string) => Response | undefined {
  return (url) => {
    if (!url.includes('api.themoviedb.org')) return undefined
    if (releaseDate === null) return new Response('Not Found', { status: 404 })
    return new Response(JSON.stringify({ id: TMDB_ID, title: 'Fight Club', release_date: releaseDate, poster_path: posterPath }), { status: 200 })
  }
}

/** Evaluates a PostgREST `or` filter such as `release_date.gte.2026-01-01,poster_url.is.null`. */
function matchesAny(row: Row, filter: string): boolean {
  return filter.split(',').some((condition) => {
    const [column, operator, ...rest] = condition.split('.')
    const value = rest.join('.')
    if (operator === 'gte') return row[column] != null && row[column] >= value
    if (operator === 'is' && value === 'null') return row[column] == null
    throw new Error(`Unsupported filter in the test stub: ${condition}`)
  })
}

/**
 * Mirrors what the handler relies on from team_holdings -- the joined movie
 * columns, the candidate filter, ordering and pagination -- and adds fault
 * injection, locally rather than broadening the shared mock.
 */
function createSyncClient(db: MockDb, failure?: 'holdings' | 'leagues' | 'update' | 'progress') {
  const client = createMockDbClient(db)
  const from = client.from.bind(client)
  const ranges: number[][] = []
  const orders: string[] = []
  const leagueBatches: string[][] = []
  client.from = (table: string) => {
    const query = from(table)
    if (table === 'job_runs') {
      query.select = () => ({
        eq: (_column: string, jobName: string) => ({
          not: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: () => ({
                  data: [...db.job_runs].reverse().find((row) => row.job_name === jobName
                    && row.metadata?.sync_release_dates_progress) ?? null,
                  error: failure === 'progress' ? { message: 'progress unavailable' } : null,
                }),
              }),
            }),
          }),
        }),
      })
    }
    if (table === 'team_holdings') {
      // Like the view, each holding carries its movie's columns (inner join).
      const movies = new Map(db.movies.map((movie) => [movie.id, movie]))
      let rows: Row[] = query.select().data.flatMap((holding: Row) => {
        const movie = movies.get(holding.movie_id)
        return movie
          ? [{ ...holding, tmdb_id: movie.tmdb_id, title: movie.title, release_date: movie.release_date, poster_url: movie.poster_url, fantasy_points: movie.fantasy_points ?? null }]
          : []
      })
      const sortKeys: string[] = []
      const page = {
        gt: (column: string, value: number) => {
          rows = rows.filter((row) => row[column] > value)
          return page
        },
        or: (filter: string) => {
          rows = rows.filter((row) => matchesAny(row, filter))
          return page
        },
        order: (column: string) => {
          orders.push(column)
          sortKeys.push(column)
          return page
        },
        range: (start: number, end: number) => {
          ranges.push([start, end])
          const sorted = [...rows].sort((a, b) => {
            for (const key of sortKeys) {
              if (a[key] !== b[key]) return a[key] < b[key] ? -1 : 1
            }
            return 0
          })
          return failure === 'holdings'
            ? { data: null, error: { message: 'holdings unavailable' } }
            : { data: sorted.slice(start, end + 1), error: null }
        },
      }
      return { select: () => page }
    }
    if (table === 'leagues') {
      const select = query.select.bind(query)
      query.select = (columns?: string) => ({
        ...select(columns),
        in: (column: string, ids: string[]) => {
          leagueBatches.push(ids)
          return failure === 'leagues'
            ? { eq: () => ({ data: null, error: { message: 'leagues unavailable' } }) }
            : select(columns).in(column, ids)
        },
      })
    }
    if (table === 'movies' && failure === 'update') {
      query.update = () => ({ eq: () => ({ select: () => ({ single: () => ({ data: null, error: { message: 'write failed' } }) }) }) })
    }
    return query
  }
  return { client, ranges, orders, leagueBatches }
}

/** A run's result with nothing failed, missing or deferred, unless overridden. */
function runResult(overrides: Partial<SyncReleaseDatesResult>): SyncReleaseDatesResult {
  return {
    movies_checked: 0,
    dates_changed: 0,
    posters_updated: 0,
    leagues_notified: 0,
    errors: [],
    not_found: [],
    deferred: 0,
    resume_after: null,
    ...overrides,
  }
}

const FIGHT_CLUB = { movie_id: MOVIE_ID, tmdb_id: TMDB_ID, title: 'Fight Club' }

Deno.test('sync-release-dates', async (t) => {
  await t.step('no-op when no candidate movies', async () => {
    const db = baseDb()
    db.movies = []
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch(tmdbResponder(today))

    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({}))
      assertEquals(calls.length, 0)
    } finally {
      restore()
    }
  })

  await t.step('no-op when TMDb date matches stored date (no write, no send)', async () => {
    const db = baseDb()
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch(tmdbResponder(today))

    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({ movies_checked: 1 }))
      assertEquals(db.movies[0].release_date, today) // unchanged
      // Only the TMDb lookup happened, no Discord webhook call
      assertEquals(calls.filter((c) => c.url.includes('discord.com')).length, 0)
    } finally {
      restore()
    }
  })

  await t.step('updates the stored date and notifies when TMDb reports a change', async () => {
    const db = baseDb()
    const { client } = createSyncClient(db)
    const newDate = '2027-01-15'
    const { calls, restore } = stubFetch(tmdbResponder(newDate))

    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({ movies_checked: 1, dates_changed: 1, leagues_notified: 1 }))
      assertEquals(db.movies[0].release_date, newDate)
      assertEquals(calls.filter((c) => c.url.includes('discord.com')).length, 1)
    } finally {
      restore()
    }
  })

  await t.step('stores the US release date, not the earlier worldwide one', async () => {
    const db = baseDb()
    db.movies[0].release_date = '2099-11-04'
    const { client } = createSyncClient(db)
    // Opens abroad on a Wednesday (TMDb's primary date), in the US that Friday.
    const { calls, restore } = stubFetch((url) => url.includes('api.themoviedb.org')
      ? new Response(JSON.stringify({
        id: TMDB_ID, title: 'Fight Club', release_date: '2099-11-04', poster_path: null,
        release_dates: { results: [
          { iso_3166_1: 'PH', release_dates: [{ type: 3, release_date: '2099-11-04T00:00:00.000Z', certification: '' }] },
          { iso_3166_1: 'US', release_dates: [{ type: 3, release_date: '2099-11-06T00:00:00.000Z', certification: 'PG' }] },
        ] },
      }), { status: 200 })
      : undefined)

    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({ movies_checked: 1, dates_changed: 1, leagues_notified: 1 }))
      assertEquals(db.movies[0].release_date, '2099-11-06')
      assertEquals(calls.filter((c) => c.url.includes('discord.com')).length, 1)
    } finally {
      restore()
    }
  })

  await t.step('moves an international movie to its home date when the US release trails it', async () => {
    const db = baseDb()
    db.movies[0].release_date = '2099-03-26'
    const { client } = createSyncClient(db)
    const { restore } = stubFetch((url) => url.includes('api.themoviedb.org')
      ? new Response(JSON.stringify({
        id: TMDB_ID, title: 'Fight Club', release_date: today, poster_path: null, origin_country: ['JP'],
        release_dates: { results: [
          { iso_3166_1: 'JP', release_dates: [{ type: 3, release_date: `${today}T00:00:00.000Z`, certification: '' }] },
          { iso_3166_1: 'US', release_dates: [{ type: 2, release_date: '2099-03-26T00:00:00.000Z', certification: '' }] },
        ] },
      }), { status: 200 })
      : undefined)

    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({ movies_checked: 1, dates_changed: 1, leagues_notified: 1 }))
      assertEquals(db.movies[0].release_date, today)
    } finally {
      restore()
    }
  })

  await t.step('keeps a released, scored movie released when TMDb moves it to a future date', async () => {
    const db = baseDb()
    db.movies[0].fantasy_points = -17.75
    const { client } = createSyncClient(db)
    // A US movie whose origin country was edited on TMDb to one it opens in later.
    const { calls, restore } = stubFetch((url) => url.includes('api.themoviedb.org')
      ? new Response(JSON.stringify({
        id: TMDB_ID, title: 'Fight Club', release_date: today, poster_path: '/new.jpg', origin_country: ['BR'],
        release_dates: { results: [
          { iso_3166_1: 'BR', release_dates: [{ type: 3, release_date: '2099-01-01T00:00:00.000Z', certification: '' }] },
          { iso_3166_1: 'US', release_dates: [{ type: 3, release_date: `${today}T00:00:00.000Z`, certification: 'PG' }] },
        ] },
      }), { status: 200 })
      : undefined)

    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({ movies_checked: 1, posters_updated: 1 }))
      assertEquals(db.movies[0].release_date, today)
      assertEquals(calls.filter((c) => c.url.includes('discord.com')).length, 0)
    } finally {
      restore()
    }
  })

  await t.step('still moves the date of a scored movie that has not released', async () => {
    const db = baseDb()
    db.movies[0].release_date = '2099-01-01'
    db.movies[0].fantasy_points = 24
    const { client } = createSyncClient(db)
    const { restore } = stubFetch(tmdbResponder('2099-02-01'))

    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({ movies_checked: 1, dates_changed: 1, leagues_notified: 1 }))
      assertEquals(db.movies[0].release_date, '2099-02-01')
    } finally {
      restore()
    }
  })

  await t.step('ignores movies with no active roster holder', async () => {
    const db = baseDb()
    db.draft_picks = []
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch(tmdbResponder('2027-01-15'))

    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({}))
      // Never even reaches out to TMDb for a movie nobody rosters
      assertEquals(calls.filter((c) => c.url.includes('api.themoviedb.org')).length, 0)
    } finally {
      restore()
    }
  })

  await t.step('skips released movies that already have a poster', async () => {
    const db = baseDb()
    db.movies[0].release_date = '1999-10-15'
    db.movies[0].poster_url = 'https://image.tmdb.org/t/p/w500/existing.jpg'
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch(tmdbResponder('1999-10-15', '/new-poster.jpg'))

    try {
      assertEquals(await runSyncReleaseDates(client, TMDB_TOKEN), runResult({}))
      assertEquals(calls.length, 0)
      assertEquals(db.movies[0].poster_url, 'https://image.tmdb.org/t/p/w500/existing.jpg')
    } finally {
      restore()
    }
  })

  await t.step('skips completed seasons and does not notify their leagues', async () => {
    const db = baseDb()
    db.leagues[0].status = 'completed'
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch(tmdbResponder('2027-01-15'))

    try {
      // Held only by the completed league: not a candidate at all.
      assertEquals(await runSyncReleaseDates(client, TMDB_TOKEN), runResult({}))
      assertEquals(calls.length, 0)

      // Also held by a league still in play: checked once, and only that
      // league (which has no Discord channel here) is notified.
      db.pickups.push({ movie_id: MOVIE_ID, league_id: 'league-2', dropped_at: null, teams: { name: 'Team B' } })
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({ movies_checked: 1, dates_changed: 1, leagues_notified: 1 }))
      assertEquals(calls.filter((c) => c.url.includes('discord.com')).length, 0)
    } finally {
      restore()
    }
  })

  await t.step('reports a movie TMDb no longer has as not found, not a failure', async () => {
    const db = baseDb()
    db.movies[0].poster_url = 'https://image.tmdb.org/t/p/w500/existing.jpg'
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch(tmdbResponder(null))

    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({ movies_checked: 1, not_found: [FIGHT_CLUB] }))
      assertEquals(db.movies[0].release_date, today)
      assertEquals(db.movies[0].poster_url, 'https://image.tmdb.org/t/p/w500/existing.jpg')
      assertEquals(calls.filter((c) => c.url.includes('discord.com')).length, 0)
    } finally {
      restore()
    }
  })

  await t.step('does not write or notify when the TMDb lookup fails', async () => {
    const db = baseDb()
    db.movies[0].poster_url = 'https://image.tmdb.org/t/p/w500/existing.jpg'
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch(() => new Response('Unauthorized', { status: 401 }))

    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({
        movies_checked: 1,
        errors: [{ ...FIGHT_CLUB, error: 'TMDb lookup failed with status 401' }],
      }))
      assertEquals(db.movies[0].release_date, today)
      assertEquals(db.movies[0].poster_url, 'https://image.tmdb.org/t/p/w500/existing.jpg')
      assertEquals(calls.filter((c) => c.url.includes('discord.com')).length, 0)
    } finally {
      restore()
    }
  })

  for (const releaseDate of [today, '1999-10-15', null]) {
    await t.step(`repairs a missing poster independently of stored release date ${releaseDate}`, async () => {
      const db = baseDb()
      db.movies[0].release_date = releaseDate
      const { client } = createSyncClient(db)
      const { calls, restore } = stubFetch(tmdbResponder(today, '/new-poster.jpg'))
      try {
        const result = await runSyncReleaseDates(client, TMDB_TOKEN)
        assertEquals(result, runResult({ movies_checked: 1, posters_updated: 1 }))
        assertEquals(db.movies[0].poster_url, 'https://image.tmdb.org/t/p/w500/new-poster.jpg')
        assertEquals(db.movies[0].release_date, releaseDate)
        assertEquals(calls.filter((c) => c.url.includes('discord.com')).length, 0)
      } finally {
        restore()
      }
    })
  }

  await t.step('replaces changed artwork and makes subsequent runs a no-op', async () => {
    const db = baseDb()
    db.movies[0].poster_url = 'https://image.tmdb.org/t/p/w500/old-poster.jpg'
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch(tmdbResponder(today, '/new-poster.jpg'))
    try {
      assertEquals((await runSyncReleaseDates(client, TMDB_TOKEN)).posters_updated, 1)
      assertEquals(db.movies[0].poster_url, 'https://image.tmdb.org/t/p/w500/new-poster.jpg')
      assertEquals((await runSyncReleaseDates(client, TMDB_TOKEN)).posters_updated, 0)
      assertEquals(calls.filter((c) => c.url.includes('discord.com')).length, 0)
    } finally {
      restore()
    }
  })

  for (const posterUrl of ['/existing.jpg', 'https://image.tmdb.org/t/p/w342/existing.jpg']) {
    await t.step(`does not rewrite equivalent artwork ${posterUrl}`, async () => {
      const db = baseDb()
      db.movies[0].poster_url = posterUrl
      const { client } = createSyncClient(db)
      const { restore } = stubFetch(tmdbResponder(today, '/existing.jpg'))
      try {
        assertEquals((await runSyncReleaseDates(client, TMDB_TOKEN)).posters_updated, 0)
        assertEquals(db.movies[0].poster_url, posterUrl)
      } finally {
        restore()
      }
    })
  }

  for (const posterPath of [null, '', 'https://untrusted.test/image.jpg', '/invalid/path.jpg']) {
    await t.step(`preserves existing artwork for an absent or invalid poster path ${posterPath}`, async () => {
      const db = baseDb()
      db.movies[0].poster_url = 'https://image.tmdb.org/t/p/w500/existing.jpg'
      const { client } = createSyncClient(db)
      const { restore } = stubFetch(tmdbResponder(today, posterPath))
      try {
        assertEquals((await runSyncReleaseDates(client, TMDB_TOKEN)).posters_updated, 0)
        assertEquals(db.movies[0].poster_url, 'https://image.tmdb.org/t/p/w500/existing.jpg')
      } finally {
        restore()
      }
    })
  }

  await t.step('refreshes artwork when TMDb has no release date', async () => {
    const db = baseDb()
    const { client } = createSyncClient(db)
    const { restore } = stubFetch(tmdbResponder('', '/new-poster.jpg'))
    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({ movies_checked: 1, posters_updated: 1 }))
      assertEquals(db.movies[0].release_date, today)
    } finally {
      restore()
    }
  })

  for (const metadata of [null, { poster_path: '/new-poster.jpg' }, { id: TMDB_ID + 1, title: 'Other movie', poster_path: '/new-poster.jpg' }]) {
    await t.step(`rejects malformed or mismatched TMDb metadata ${JSON.stringify(metadata)}`, async () => {
      const db = baseDb()
      db.movies[0].poster_url = 'https://image.tmdb.org/t/p/w500/existing.jpg'
      const { client } = createSyncClient(db)
      const { restore } = stubFetch(() => new Response(JSON.stringify(metadata), { status: 200 }))
      try {
        const result = await runSyncReleaseDates(client, TMDB_TOKEN)
        assertEquals(result.errors, [{ ...FIGHT_CLUB, error: 'Invalid TMDb movie response' }])
        assertEquals(result.posters_updated, 0)
        assertEquals(db.movies[0].poster_url, 'https://image.tmdb.org/t/p/w500/existing.jpg')
      } finally {
        restore()
      }
    })
  }

  await t.step('reports update failures without claiming a poster/date change or notifying', async () => {
    const db = baseDb()
    const { client } = createSyncClient(db, 'update')
    const { calls, restore } = stubFetch(tmdbResponder('2027-01-15', '/new-poster.jpg'))
    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({
        movies_checked: 1,
        errors: [{ ...FIGHT_CLUB, error: 'Failed to update movie metadata: write failed' }],
      }))
      assertEquals(db.movies[0].poster_url, null)
      assertEquals(db.movies[0].release_date, today)
      assertEquals(calls.filter((c) => c.url.includes('discord.com')).length, 0)
    } finally {
      restore()
    }
  })

  await t.step('continues refreshing other movies after a lookup failure', async () => {
    const db = baseDb()
    db.movies.push({ id: 'movie-2', tmdb_id: TMDB_ID + 1, title: 'Other movie', release_date: null, poster_url: null })
    db.pickups.push({ movie_id: 'movie-2', league_id: LEAGUE_ID, dropped_at: null, teams: { name: 'Team A' } })
    const { client } = createSyncClient(db)
    const { restore } = stubFetch((url) => new URL(url).pathname.endsWith(`/${TMDB_ID}`)
      ? new Response('Unauthorized', { status: 401 })
      : new Response(JSON.stringify({ id: TMDB_ID + 1, title: 'Other movie', poster_path: '/new-poster.jpg' }), { status: 200 }))
    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({
        movies_checked: 2,
        posters_updated: 1,
        errors: [{ ...FIGHT_CLUB, error: 'TMDb lookup failed with status 401' }],
      }))
      assertEquals(db.movies[0].poster_url, null)
      assertEquals(db.movies[1].poster_url, 'https://image.tmdb.org/t/p/w500/new-poster.jpg')
    } finally {
      restore()
    }
  })

  await t.step('updates both fields once and notifies every league holding the movie', async () => {
    const db = baseDb()
    db.pickups.push({ movie_id: MOVIE_ID, league_id: 'league-2', dropped_at: null, teams: { name: 'Team B' } })
    const { client } = createSyncClient(db)
    const { restore } = stubFetch(tmdbResponder('2027-01-15', '/new-poster.jpg'))
    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({ movies_checked: 1, dates_changed: 1, posters_updated: 1, leagues_notified: 2 }))
      assertEquals(db.movies[0].release_date, '2027-01-15')
      assertEquals(db.movies[0].poster_url, 'https://image.tmdb.org/t/p/w500/new-poster.jpg')
    } finally {
      restore()
    }
  })

  await t.step('excludes dropped movies and invalid TMDb IDs', async () => {
    const db = baseDb()
    db.draft_picks[0].dropped_at = today
    db.movies.push({ id: 'invalid-tmdb', tmdb_id: 0, title: 'Local movie', release_date: today, poster_url: null })
    db.pickups.push({ movie_id: 'invalid-tmdb', league_id: LEAGUE_ID, dropped_at: null, teams: { name: 'Team A' } })
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch(tmdbResponder(today, '/new-poster.jpg'))
    try {
      assertEquals((await runSyncReleaseDates(client, TMDB_TOKEN)).movies_checked, 0)
      assertEquals(calls.length, 0)
      assertEquals(db.movies[0].poster_url, null)
    } finally {
      restore()
    }
  })

  await t.step('checks release dates first and defers the rest once the time budget runs out', async () => {
    const db = baseDb()
    // Sorts ahead of MOVIE_ID, but only needs a poster, so it waits.
    db.movies.push({ id: 'movie-0', tmdb_id: TMDB_ID + 1, title: 'Old movie', release_date: '1999-10-15', poster_url: null })
    db.pickups.push({ movie_id: 'movie-0', league_id: LEAGUE_ID, dropped_at: null, teams: { name: 'Team A' } })
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch(tmdbResponder(today, '/new-poster.jpg'))
    // Each clock read advances a second, so a 1.5s budget allows one lookup.
    let reads = 0
    const now = () => reads++ * 1000
    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN, undefined, { now, timeBudgetMs: 1500 })
      assertEquals(result, runResult({
        movies_checked: 1, posters_updated: 1, deferred: 1,
        resume_after: { movie_id: MOVIE_ID, date_check: true },
      }))
      assertEquals(calls.map((c) => c.url), [`https://api.themoviedb.org/3/movie/${TMDB_ID}?append_to_response=release_dates`])
      assertEquals(db.movies[0].poster_url, 'https://image.tmdb.org/t/p/w500/new-poster.jpg')
      assertEquals(db.movies[1].poster_url, null)
    } finally {
      restore()
    }
  })

  await t.step('pages ordered holdings and batches the league status lookups', async () => {
    const db = baseDb()
    db.team_holdings = Array.from({ length: 1001 }, (_, i) => ({ movie_id: MOVIE_ID, league_id: `league-${i}`, team_name: 'Team A' }))
    const { client, ranges, orders, leagueBatches } = createSyncClient(db)
    const { restore } = stubFetch(tmdbResponder(today, '/new-poster.jpg'))
    try {
      assertEquals(await runSyncReleaseDates(client, TMDB_TOKEN), runResult({ movies_checked: 1, posters_updated: 1 }))
      assertEquals(ranges, [[0, 999], [1000, 1999]])
      // OFFSET paging is only stable over a total order.
      assertEquals(orders, ['movie_id', 'league_id', 'movie_id', 'league_id'])
      assertEquals(leagueBatches.map((batch) => batch.length), [150, 150, 150, 150, 150, 150, 101])
      assertEquals(new Set(leagueBatches.flat()).size, 1001)
    } finally {
      restore()
    }
  })

  await t.step('resumes across runs until missing posters are reached, then starts a new sweep', async () => {
    const db = baseDb()
    db.movies[0].poster_url = 'https://image.tmdb.org/t/p/w500/existing.jpg'
    db.movies.push(
      { id: 'movie-2', tmdb_id: 551, title: 'Upcoming', release_date: today, poster_url: null },
      { id: 'movie-0', tmdb_id: 552, title: 'Old movie', release_date: '1999-10-15', poster_url: null },
    )
    db.pickups.push(...['movie-2', 'movie-0'].map((movie_id) => ({ movie_id, league_id: LEAGUE_ID, dropped_at: null })))
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch((url) => new Response(JSON.stringify({
      id: Number(new URL(url).pathname.split('/').pop()), title: 'Movie', release_date: today, poster_path: '/existing.jpg',
    })))
    try {
      const results = []
      for (let run = 0; run < 4; run++) {
        let reads = 0
        const result = await runSyncReleaseDates(client, TMDB_TOKEN, undefined, {
          now: () => reads++ * 1000, timeBudgetMs: 1500,
        })
        results.push(result)
        await startJobRun('sync-release-dates').finish(client, {
          processed: result.movies_checked, failed: result.errors.length,
          metadata: { sync_release_dates_progress: { resume_after: result.resume_after } },
        })
      }
      assertEquals(calls.map((call) => Number(new URL(call.url).pathname.split('/').pop())), [550, 551, 552, 550])
      assertEquals(results.map((result) => result.deferred), [2, 1, 0, 1])
      assertEquals(results[2].resume_after, null)
      assertEquals(db.movies[2].poster_url, 'https://image.tmdb.org/t/p/w500/existing.jpg')
    } finally {
      restore()
    }
  })

  for (const dateCheck of [true, false]) {
    await t.step(`resumes past a removed checkpoint (date check: ${dateCheck}) and ignores aborted or unrelated runs`, async () => {
      const db = baseDb()
      db.movies[0].release_date = '1999-10-15'
      db.job_runs = [
        { job_name: 'sync-release-dates', metadata: { sync_release_dates_progress: {
          resume_after: { movie_id: 'deleted-movie', date_check: dateCheck },
        } } },
        { job_name: 'sync-release-dates', status: 'failed', metadata: null },
        { job_name: 'other-job', metadata: { sync_release_dates_progress: {
          resume_after: { movie_id: 'zzz', date_check: false },
        } } },
      ]
      const { client } = createSyncClient(db)
      const { calls, restore } = stubFetch(tmdbResponder(today, '/poster.jpg'))
      try {
        const result = await runSyncReleaseDates(client, TMDB_TOKEN)
        assertEquals(result.posters_updated, 1)
        assertEquals(result.resume_after, null)
        assertEquals(calls.length, 1)
      } finally {
        restore()
      }
    })
  }

  await t.step('clears an empty remaining tail so new candidates are checked on the next sweep', async () => {
    const db = baseDb()
    db.job_runs = [{ job_name: 'sync-release-dates', metadata: { sync_release_dates_progress: {
      resume_after: { movie_id: 'removed-last-movie', date_check: false },
    } } }]
    const { client } = createSyncClient(db)
    const { calls, restore } = stubFetch(tmdbResponder(today))
    try {
      const result = await runSyncReleaseDates(client, TMDB_TOKEN)
      assertEquals(result, runResult({}))
      assertEquals(calls.length, 0)
      await startJobRun('sync-release-dates').finish(client, {
        processed: 0, failed: 0,
        metadata: { sync_release_dates_progress: { resume_after: result.resume_after } },
      })
      assertEquals((await runSyncReleaseDates(client, TMDB_TOKEN)).movies_checked, 1)
    } finally {
      restore()
    }
  })

  await t.step('bounds a late lookup and its retry by the remaining sweep budget', async () => {
    const { client } = createSyncClient(baseDb())
    let reads = 0
    let attempts = 0
    const fakeFetch: typeof fetch = async (_input, init) => {
      const signal = (init as RequestInit).signal!
      attempts++
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', onAbort)
          resolve()
        }, attempts === 1 ? 100 : 2000)
        const onAbort = () => { clearTimeout(timer); reject(signal.reason) }
        signal.addEventListener('abort', onAbort, { once: true })
      })
      return new Response('Unavailable', { status: 503 })
    }
    const started = performance.now()
    const result = await runSyncReleaseDates(client, TMDB_TOKEN, fakeFetch, {
      // Simulate a lookup starting 39 seconds into the real 40-second budget.
      now: () => reads++ === 0 ? 0 : 39_000,
    })
    assert(performance.now() - started < 2000, 'lookup/retry must stop when the remaining second expires')
    assertEquals(attempts, 2)
    assertEquals(result, runResult({ movies_checked: 1, deferred: 1 }))
  })

  await t.step('defers a response body that stalls until the sweep deadline', async () => {
    const db = baseDb()
    const previousCursor = { movie_id: 'movie-0', date_check: true }
    db.job_runs = [{ job_name: 'sync-release-dates', metadata: { sync_release_dates_progress: {
      resume_after: previousCursor,
    } } }]
    const { client } = createSyncClient(db)
    const fakeFetch: typeof fetch = (_input, init) => {
      const signal = (init as RequestInit).signal!
      return Promise.resolve(new Response(new ReadableStream({
        start(controller) {
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
        },
      })))
    }
    const result = await runSyncReleaseDates(client, TMDB_TOKEN, fakeFetch, { timeBudgetMs: 50 })
    assertEquals(result, runResult({ movies_checked: 1, deferred: 1, resume_after: previousCursor }))
    assertEquals((await runSyncReleaseDates(client, TMDB_TOKEN,
      async () => tmdbResponder(today, '/poster.jpg')('https://api.themoviedb.org/3/movie/550')!
    )).posters_updated, 1)
  })

  for (const failure of ['holdings', 'leagues', 'progress'] as const) {
    await t.step(`fails the job when the ${failure} query fails`, async () => {
      const { client } = createSyncClient(baseDb(), failure)
      const { calls, restore } = stubFetch(tmdbResponder(today))
      try {
        await assertRejects(() => runSyncReleaseDates(client, TMDB_TOKEN), Error, `${failure} unavailable`)
        assertEquals(calls.length, 0)
      } finally {
        restore()
      }
    })
  }
})
