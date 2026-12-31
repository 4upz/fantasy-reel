/**
 * The caller's own auto-draft settings and what the bot would pick next.
 *
 * POST { league_id } from an active member -> { available: false } while the
 * `auto_draft` flag is off for the league, otherwise the caller's switch and
 * mode, the modes this league can use, and up to three picks. This is the only
 * way a mode reaches a client, and only its owner's.
 *
 * POST {} -> { available }: whether any of the caller's leagues has auto-draft,
 * which is what decides if ranking a wishlist is offered.
 *
 * POST { ranking: true } -> { season_year, after_season }: the TMDb ids on the
 * caller's wishlist that open after the season they are drafting for, which the
 * bot passes over. With several drafts ahead, after the last season to end.
 */
import {
  authenticateRequest, createServiceClient, errorResponse, handleCorsPreflightRequest,
  internalErrorResponse, isAuthError, isValidUUID, jsonResponse,
} from '../_shared/utils.ts'
import { createLogger, serializeError } from '../_shared/logger.ts'
import {
  type AutoDraftLeague, counterpickChoices, draftedTmdbIds, draftSources, projectionsAllowed,
} from '../_shared/auto-draft.ts'
import {
  type AutoDraftMode, type CounterpickOption, type Choice, draftChoices, type EligibleMovie, POPULAR_PAGES,
} from '../_shared/auto-draft-choice.ts'
import { DraftSubmissionError, readDraftBody } from '../_shared/draft-submissions.ts'
import { mapConcurrent } from '../_shared/concurrency.ts'
import { getMovieDetails } from '../_shared/movie-details.ts'
import { asFlagClient, type FeatureFlag, flagAllowsSeries, getFlag } from '../_shared/feature-flags.ts'
import { throttleUser } from '../_shared/rate-limit.ts'

const log = createLogger('get-auto-draft')
const PREVIEW_COUNT = 3
/** Each needs its details looked up, cached for a day. */
const MAX_DATED_MOVIES = 200

Deno.serve(async (req) => {
  const corsResponse = handleCorsPreflightRequest(req)
  if (corsResponse) return corsResponse
  try {
    const authResult = await authenticateRequest(req)
    if (isAuthError(authResult)) return authResult
    const { user } = authResult
    const { league_id, ranking } = await readDraftBody(req)
    if (league_id !== undefined && (typeof league_id !== 'string' || !isValidUUID(league_id))) {
      return errorResponse('Valid league_id is required', 400)
    }

    const service = createServiceClient()
    const flag = await getFlag(asFlagClient(service), 'auto_draft')
    if (!flag.enabled) return jsonResponse({ available: false })
    if (league_id === undefined) {
      const leagues = await leaguesWithAutoDraft(service, flag, user.id)
      if (ranking !== true) return jsonResponse({ available: leagues.length > 0 })
      const throttled = await throttleUser('auto_draft_preview', user.id, log, service)
      return throttled ?? jsonResponse(await openingAfterSeason(service, leagues, user.id))
    }

    const [leagueResult, participantResult] = await Promise.all([
      service.from('leagues').select('id, status, season_year, season_end, series_id, double_points_over_90').eq('id', league_id).maybeSingle(),
      service.from('league_participants').select('teams(id)').eq('league_id', league_id).eq('user_id', user.id).eq('status', 'active').maybeSingle(),
    ])
    if (leagueResult.error || participantResult.error) throw leagueResult.error ?? participantResult.error
    const league = leagueResult.data as (AutoDraftLeague & { status: string }) | null
    // PostgREST returns a one-to-one embed as an object, and types it as a list.
    const teams = participantResult.data?.teams as unknown as { id: string } | Array<{ id: string }> | null | undefined
    const teamId = Array.isArray(teams) ? teams[0]?.id : teams?.id
    // An unknown league answers like a foreign one, so ids cannot be probed.
    if (!league || !teamId) return errorResponse('You are not a member of this league', 403)
    if (!flagAllowsSeries(flag, league.series_id)) return jsonResponse({ available: false })

    const throttled = await throttleUser('auto_draft_preview', user.id, log, service)
    if (throttled) return throttled

    const { data: row, error } = await service.from('team_auto_draft').select('enabled, mode, set_by').eq('team_id', teamId).maybeSingle()
    if (error) throw error
    const mode = (row?.mode ?? 'wishlist') as AutoDraftMode
    const settings = {
      available: true,
      team_id: teamId,
      enabled: row?.enabled ?? false,
      set_by_commissioner: !!row?.enabled && row.set_by !== user.id,
      mode,
    }

    try {
      const sources = draftSources(service, league, user.id, log)
      const [canProject, next] = await Promise.all([
        hasProjections(service, league, sources),
        previewPicks(service, league, teamId, mode, sources),
      ])
      return jsonResponse({ ...settings, modes: modesFor(canProject || mode === 'projected'), next_picks: next })
    } catch (previewError) {
      // TMDb being down must not take the switch away.
      log.warn('auto-draft preview failed', { league_id, error: serializeError(previewError) })
      return jsonResponse({ ...settings, modes: modesFor(mode === 'projected'), next_picks: null })
    }
  } catch (error) {
    if (error instanceof DraftSubmissionError) return errorResponse(error.message, error.status)
    return internalErrorResponse(error, log)
  }
})

type MemberLeague = Pick<AutoDraftLeague, 'series_id' | 'season_year' | 'season_end'> & { status: string }

async function leaguesWithAutoDraft(service: ReturnType<typeof createServiceClient>, flag: FeatureFlag, userId: string): Promise<MemberLeague[]> {
  const { data, error } = await service.from('league_participants').select('leagues!inner(series_id, status, season_year, season_end)')
    .eq('user_id', userId).eq('status', 'active')
  if (error) throw error
  const rows = (data ?? []) as unknown as Array<{ leagues: MemberLeague }>
  return rows.map((row) => row.leagues).filter((league) => flagAllowsSeries(flag, league.series_id))
}

async function openingAfterSeason(service: ReturnType<typeof createServiceClient>, leagues: MemberLeague[], userId: string) {
  const season = leagues.filter((league) => league.status === 'setup' || league.status === 'drafting')
    .sort((a, b) => b.season_end.localeCompare(a.season_end))[0]
  if (!season) return { season_year: null, after_season: [] }
  const { data, error } = await service.from('wishlisted_movies').select('tmdb_id').eq('user_id', userId)
    .order('added_at', { ascending: false }).limit(MAX_DATED_MOVIES)
  if (error) throw error
  const late = await mapConcurrent(data as Array<{ tmdb_id: number }>, 8, async ({ tmdb_id }) => {
    try {
      const { release_date } = await getMovieDetails(tmdb_id, log)
      return release_date && release_date > season.season_end ? [tmdb_id] : []
    } catch {
      // A mark is a hint; without a date there is nothing to say.
      return []
    }
  })
  return { season_year: season.season_year, after_season: late.flat() }
}

function modesFor(projected: boolean): AutoDraftMode[] {
  return projected ? ['wishlist', 'projected', 'popular'] : ['wishlist', 'popular']
}

type Sources = ReturnType<typeof draftSources>

/** Projected is offered only where it would do something: a season with at least one projection. */
async function hasProjections(service: ReturnType<typeof createServiceClient>, league: AutoDraftLeague, sources: Sources): Promise<boolean> {
  if (!await projectionsAllowed(service, league)) return false
  const pages = await Promise.all(Array.from({ length: POPULAR_PAGES }, (_, index) => sources.popularPage(index + 1)))
  return (await sources.projectedPoints(pages.flat())).size > 0
}

async function previewPicks(
  service: ReturnType<typeof createServiceClient>, league: AutoDraftLeague & { status: string }, teamId: string,
  mode: AutoDraftMode, sources: Sources,
) {
  const choices: Array<Choice<EligibleMovie | CounterpickOption>> = []
  if (league.status === 'counterpicking') {
    for await (const choice of counterpickChoices(service, league, teamId, log)) {
      if (choices.push(choice) === PREVIEW_COUNT) break
    }
  } else if (league.status === 'setup' || league.status === 'drafting') {
    for await (const choice of draftChoices(mode, await draftedTmdbIds(service, league.id), sources)) {
      if (choices.push(choice) === PREVIEW_COUNT) break
    }
  }
  return choices.map(({ movie, reason }) => ({
    tmdb_id: movie.tmdb_id, title: movie.title, poster_url: movie.poster_url, release_date: movie.release_date, reason,
  }))
}
