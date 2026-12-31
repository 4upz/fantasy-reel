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
import { asFlagClient, type FeatureFlag, flagAllowsSeries, getFlag } from '../_shared/feature-flags.ts'
import { throttleUser } from '../_shared/rate-limit.ts'

const log = createLogger('get-auto-draft')
const PREVIEW_COUNT = 3

Deno.serve(async (req) => {
  const corsResponse = handleCorsPreflightRequest(req)
  if (corsResponse) return corsResponse
  try {
    const authResult = await authenticateRequest(req)
    if (isAuthError(authResult)) return authResult
    const { user } = authResult
    const { league_id } = await readDraftBody(req)
    if (league_id !== undefined && (typeof league_id !== 'string' || !isValidUUID(league_id))) {
      return errorResponse('Valid league_id is required', 400)
    }

    const service = createServiceClient()
    const flag = await getFlag(asFlagClient(service), 'auto_draft')
    if (!flag.enabled) return jsonResponse({ available: false })
    if (league_id === undefined) return jsonResponse({ available: await inAnyLeague(service, flag, user.id) })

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

async function inAnyLeague(service: ReturnType<typeof createServiceClient>, flag: FeatureFlag, userId: string): Promise<boolean> {
  const { data, error } = await service.from('league_participants').select('leagues!inner(series_id)')
    .eq('user_id', userId).eq('status', 'active')
  if (error) throw error
  const rows = (data ?? []) as unknown as Array<{ leagues: { series_id: string } }>
  return rows.some((row) => flagAllowsSeries(flag, row.leagues.series_id))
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
    choices.push(...(await counterpickChoices(service, league, teamId, log)).slice(0, PREVIEW_COUNT))
  } else if (league.status === 'setup' || league.status === 'drafting') {
    for await (const choice of draftChoices(mode, await draftedTmdbIds(service, league.id), sources)) {
      if (choices.push(choice) === PREVIEW_COUNT) break
    }
  }
  return choices.map(({ movie, reason }) => ({
    tmdb_id: movie.tmdb_id, title: movie.title, poster_url: movie.poster_url, release_date: movie.release_date, reason,
  }))
}
