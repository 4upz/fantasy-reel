/**
 * Auto-draft: the reads behind auto-draft-choice.ts, and the loop that plays
 * every turn belonging to a team with it on.
 *
 * The database decides whose turn it is and whether the bot may play it
 * (`get_auto_draft_turn`, `commit_auto_draft_pick`), so any number of runners
 * can work on one league: the second to commit is told the draft has moved on.
 * That is what lets a run start straight after a pick and the once-a-minute
 * cron act as the safety net, with no lease between them.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  type AutoDraftMode, type Choice, type CounterpickOption, counterpickOrder, draftChoices, type DraftSources,
} from './auto-draft-choice.ts'
import { DraftMovieMetadataError, resolveDraftMovieMetadata } from './draft-movie-metadata.ts'
import { fantasyPointsForTomatometer } from './fantasy-points.ts'
import { asFlagClient, flagAllowsSeries, getFlag } from './feature-flags.ts'
import { startDraftLiveActivitySync } from './draft-live-activity.ts'
import { createLogger, type Logger, serializeError } from './logger.ts'
import { getMovieDetails, InvalidMovieMetadataError } from './movie-details.ts'
import { fromProjectionRow, type MovieProjectionRow, toMovieProjection } from './projection-model.ts'
import { cachedTmdbFetch, cacheKeyForUrl } from './tmdb-cache.ts'
import { TMDbApiError, tmdbGetJson } from './tmdb.ts'
import { utcDate } from './utils.ts'

/** How long one run keeps playing turns before leaving the rest to the cron. */
export const RUN_BUDGET_MS = 45_000
const POPULAR_TTL_SECONDS = 30 * 60
/** How overdue a turn gets, while lookups fail, before the player and commissioner are told. */
const REPORT_FAILED_LOOKUP_MS = 10 * 60 * 1000
/** Lost races in a row before a run steps aside; each one means someone else picked. */
const MAX_CONFLICTS = 5

export interface AutoDraftLeague {
  id: string
  season_year: number
  season_end: string
  series_id: string | null
  double_points_over_90: boolean
}

export type DraftableMovie = Awaited<ReturnType<typeof resolveDraftMovieMetadata>>

export async function loadAutoDraftLeague(client: SupabaseClient, leagueId: string): Promise<AutoDraftLeague> {
  const { data, error } = await client.from('leagues')
    .select('id, season_year, season_end, series_id, double_points_over_90').eq('id', leagueId).single()
  if (error) throw error
  return data as AutoDraftLeague
}

async function popularPage(league: AutoDraftLeague, page: number, log: Logger): Promise<number[]> {
  const today = utcDate()
  const seasonStart = `${league.season_year}-01-01`
  const url = new URL('https://api.themoviedb.org/3/discover/movie')
  for (const [key, value] of Object.entries({
    language: 'en-US', region: 'US', include_adult: 'false', include_video: 'false', page: String(page),
    'primary_release_date.gte': today > seasonStart ? today : seasonStart,
    'primary_release_date.lte': league.season_end, with_release_type: '2|3', sort_by: 'popularity.desc',
  })) url.searchParams.set(key, value)
  return await cachedTmdbFetch<number[]>(cacheKeyForUrl('auto_draft_popular', url), POPULAR_TTL_SECONDS, async () => {
    const token = Deno.env.get('TMDB_API_KEY')
    if (!token) throw new Error('TMDB_API_KEY not configured')
    const data = await tmdbGetJson<{ results: Array<{ id: number }> }>(url.toString(), token)
    return data.results.map((movie) => movie.id)
  }, log)
}

/** Whether this league may see projections, and so whether the bot may use them. */
export async function projectionsAllowed(client: SupabaseClient, league: AutoDraftLeague): Promise<boolean> {
  return flagAllowsSeries(await getFlag(asFlagClient(client), 'projections_display'), league.series_id)
}

/**
 * Projected points for the movies that have a number a player would be shown.
 * Unfinished, frozen and thin-history projections count as having none.
 */
async function projectedPoints(
  client: SupabaseClient, league: AutoDraftLeague, tmdbIds: number[],
): Promise<Map<number, number>> {
  const points = new Map<number, number>()
  if (tmdbIds.length === 0 || !await projectionsAllowed(client, league)) return points
  const { data, error } = await client.from('movie_projections').select('*')
    .in('tmdb_id', tmdbIds).eq('partial', false).is('frozen_at', null)
  if (error) throw error
  for (const row of data as MovieProjectionRow[]) {
    const projection = toMovieProjection(fromProjectionRow(row), league.double_points_over_90)
    if (!projection.insufficient_history) points.set(Number(row.tmdb_id), projection.expected_points)
  }
  return points
}

/**
 * Points for movies whose Tomatometer is already out. `movies` holds it for
 * movies on a roster somewhere, the projections corpus for the rest.
 */
async function scoredPoints(client: SupabaseClient, league: AutoDraftLeague, tmdbIds: number[]): Promise<Map<number, number>> {
  const points = new Map<number, number>()
  if (tmdbIds.length === 0) return points
  const [movies, corpus] = await Promise.all([
    client.from('movies').select('tmdb_id, combined_score').in('tmdb_id', tmdbIds).not('combined_score', 'is', null),
    client.from('film_corpus').select('tmdb_id, rt_critic').in('tmdb_id', tmdbIds).not('rt_critic', 'is', null),
  ])
  if (movies.error || corpus.error) throw movies.error ?? corpus.error
  const add = (tmdbId: number, score: number) => {
    points.set(Number(tmdbId), fantasyPointsForTomatometer(Number(score), league.double_points_over_90))
  }
  for (const row of corpus.data) add(row.tmdb_id, row.rt_critic)
  // The nightly score sync is the fresher of the two.
  for (const row of movies.data) add(row.tmdb_id, row.combined_score)
  return points
}

/** `fallback` is for a movie TMDb has no usable record of. An outage throws. */
async function popularity(tmdbId: number, log: Logger, fallback: number): Promise<number> {
  try {
    return (await getMovieDetails(tmdbId, log)).popularity ?? fallback
  } catch (error) {
    if (error instanceof InvalidMovieMetadataError || (error instanceof TMDbApiError && error.status === 404)) return fallback
    throw error
  }
}

export function draftSources(
  client: SupabaseClient, league: AutoDraftLeague, userId: string, log: Logger,
): DraftSources<DraftableMovie> {
  const pages = new Map<number, Promise<number[]>>()
  const scores = new Map<number, number | null>()
  return {
    async wishlist() {
      const [wishlist, ranks] = await Promise.all([
        client.from('wishlisted_movies').select('tmdb_id').eq('user_id', userId),
        client.from('wishlist_ranks').select('tmdb_id, position').eq('user_id', userId),
      ])
      if (wishlist.error || ranks.error) throw wishlist.error ?? ranks.error
      const rankOf = new Map(ranks.data.map((row) => [row.tmdb_id, row.position]))
      return wishlist.data.map(({ tmdb_id }) => ({ tmdb_id, rank: rankOf.get(tmdb_id) ?? null }))
    },
    popularPage(page) {
      if (!pages.has(page)) pages.set(page, popularPage(league, page, log))
      return pages.get(page)!
    },
    projectedPoints: (tmdbIds) => projectedPoints(client, league, tmdbIds),
    // The same pages are walked more than once per choice.
    async scoredPoints(tmdbIds) {
      const unread = tmdbIds.filter((id) => !scores.has(id))
      const found = await scoredPoints(client, league, unread)
      for (const id of unread) scores.set(id, found.get(id) ?? null)
      return new Map(tmdbIds.flatMap((id) => scores.get(id) == null ? [] : [[id, scores.get(id)!] as const]))
    },
    popularity: (tmdbId) => popularity(tmdbId, log, 0),
    async verify(tmdbId) {
      try {
        const movie = await resolveDraftMovieMetadata(tmdbId, league.season_year, log)
        // Legal to draft by hand, but it could never score this season.
        return movie.release_date <= league.season_end ? movie : null
      } catch (error) {
        if (error instanceof DraftMovieMetadataError && (error.status !== 503 || error.unusable)) return null
        throw error
      }
    },
  }
}

export async function* counterpickChoices(
  client: SupabaseClient, league: AutoDraftLeague, teamId: string, log: Logger,
): AsyncGenerator<Choice<CounterpickOption>> {
  const { data: options, error } = await client.rpc('get_counterpick_options', { p_league_id: league.id, p_team_id: teamId })
  if (error) throw error
  if (!options?.length) return
  const { data: movies, error: movieError } = await client.from('movies').select('id, tmdb_id')
    .in('id', options.map((option: { movie_id: string }) => option.movie_id))
  if (movieError) throw movieError
  const tmdbIds = new Map(movies.map((movie) => [movie.id, movie.tmdb_id]))
  yield* counterpickOrder(
    options.map((option: { movie_id: string; movie_title: string; poster_url: string | null; release_date: string }) => ({
      movie_id: option.movie_id, tmdb_id: tmdbIds.get(option.movie_id)!, title: option.movie_title,
      poster_url: option.poster_url, release_date: option.release_date,
    })),
    league.season_end,
    {
      projectedPoints: (ids) => projectedPoints(client, league, ids),
      scoredPoints: (ids) => scoredPoints(client, league, ids),
      // Unknown is not the same as unpopular: it goes last.
      popularity: (tmdbId) => popularity(tmdbId, log, Number.MAX_VALUE),
    },
  )
}

export async function draftedTmdbIds(client: SupabaseClient, leagueId: string): Promise<Set<number>> {
  const { data, error } = await client.from('draft_picks').select('movies(tmdb_id)').eq('league_id', leagueId)
  if (error) throw error
  return new Set(data.map((pick) => (pick.movies as unknown as { tmdb_id: number }).tmdb_id))
}

interface AutoDraftTurn {
  phase: 'draft' | 'counterpick'
  team_id: string
  user_id: string
  mode: AutoDraftMode
  expected_pick: number
  wait_ms: number
}

/** The row id of the movie to pick, or null when there is nothing left to take. */
async function chooseMovie(
  client: SupabaseClient, league: AutoDraftLeague, turn: AutoDraftTurn, log: Logger,
): Promise<string | null> {
  if (turn.phase === 'counterpick') {
    const { value } = await counterpickChoices(client, league, turn.team_id, log).next()
    return value?.movie.movie_id ?? null
  }
  const taken = await draftedTmdbIds(client, league.id)
  for await (const { movie } of draftChoices(turn.mode, taken, draftSources(client, league, turn.user_id, log))) {
    const { data, error } = await client.from('movies').upsert(movie, { onConflict: 'tmdb_id' }).select('id').single()
    if (error) throw error
    return data.id
  }
  return null
}

async function reportStuck(client: SupabaseClient, leagueId: string, turn: AutoDraftTurn, lookupFailed: boolean): Promise<void> {
  const { error } = await client.rpc('report_auto_draft_stuck', {
    p_league_id: leagueId, p_team_id: turn.team_id, p_turn: `${turn.phase}:${turn.expected_pick}`, p_lookup_failed: lookupFailed,
  })
  if (error) throw error
}

export interface RunDeps {
  deadline?: number
  sleep?: (ms: number) => Promise<void>
  choose?: typeof chooseMovie
}

/** Plays bot turns in one league until a person is up, the draft ends, or time runs out. Returns picks made. */
export async function runAutoDraft(client: SupabaseClient, leagueId: string, log: Logger, deps: RunDeps = {}): Promise<number> {
  const {
    deadline = Date.now() + RUN_BUDGET_MS,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    choose = chooseMovie,
  } = deps
  let league: AutoDraftLeague | undefined
  let picks = 0
  let conflicts = 0
  while (Date.now() < deadline && conflicts < MAX_CONFLICTS) {
    const { data, error } = await client.rpc('get_auto_draft_turn', { p_league_id: leagueId })
    if (error) throw error
    const turn = data?.[0] as AutoDraftTurn | undefined
    if (!turn) return picks
    if (turn.wait_ms > 0) {
      if (Date.now() + turn.wait_ms >= deadline) return picks
      // Read the turn again afterwards: someone may have picked or switched it off.
      await sleep(turn.wait_ms)
      continue
    }
    league ??= await loadAutoDraftLeague(client, leagueId)
    let movieId: string | null
    try {
      movieId = await choose(client, league, turn, log)
    } catch (error) {
      // Never settle for a worse movie because a lookup failed. The cron keeps
      // trying; people hear about it once it has gone on for a while.
      if (turn.wait_ms < -REPORT_FAILED_LOOKUP_MS) await reportStuck(client, leagueId, turn, true)
      throw error
    }
    if (!movieId) {
      await reportStuck(client, leagueId, turn, false)
      log.warn('auto-draft found nothing to pick', { league_id: leagueId, phase: turn.phase, expected_pick: turn.expected_pick })
      return picks
    }
    const { error: commitError } = await client.rpc('commit_auto_draft_pick', {
      p_league_id: leagueId, p_team_id: turn.team_id, p_movie_id: movieId,
      p_expected_pick: turn.expected_pick, p_phase: turn.phase, p_request_id: crypto.randomUUID(),
    })
    if (!commitError) {
      picks++
      conflicts = 0
      startDraftLiveActivitySync(client, leagueId)
      log.info('auto-draft picked', { league_id: leagueId, phase: turn.phase, expected_pick: turn.expected_pick })
    } else if (['PT400', 'PT403', 'PT409'].includes(commitError.code)) {
      conflicts++
    } else {
      throw commitError
    }
  }
  return picks
}

/**
 * Starts a run after the response is sent. A league with nobody on auto-draft
 * costs one quick query. Without a runtime to keep it alive the cron picks the
 * turn up within a minute.
 */
export function startAutoDraft(client: SupabaseClient, leagueId: string): void {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime
  if (!runtime?.waitUntil) return
  const log = createLogger('shared/auto-draft')
  runtime.waitUntil(runAutoDraft(client, leagueId, log).catch((error) => {
    log.warn('auto-draft run failed; the cron will retry', { league_id: leagueId, error: serializeError(error) })
  }))
}
