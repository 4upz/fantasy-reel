/**
 * Turns auto-draft on or off for one team, or changes how it picks.
 *
 * POST { league_id, team_id, enabled?, mode? }. A player may change both for
 * their own team; the commissioner may change `enabled` for anyone. The
 * database enforces that, so this only validates and starts the bot.
 */
import {
  authenticateRequest, createServiceClient, errorResponse, handleCorsPreflightRequest,
  internalErrorResponse, isAuthError, isValidUUID, jsonResponse,
} from '../_shared/utils.ts'
import { createLogger } from '../_shared/logger.ts'
import { startAutoDraft } from '../_shared/auto-draft.ts'
import { DraftSubmissionError, readDraftBody, throwDraftRpcError } from '../_shared/draft-submissions.ts'
import { throttleUser } from '../_shared/rate-limit.ts'
import { startDraftLiveActivitySync } from '../_shared/draft-live-activity.ts'

const log = createLogger('set-auto-draft')
const MODES = ['wishlist', 'projected', 'popular']

Deno.serve(async (req) => {
  const corsResponse = handleCorsPreflightRequest(req)
  if (corsResponse) return corsResponse
  try {
    const authResult = await authenticateRequest(req)
    if (isAuthError(authResult)) return authResult
    const { user } = authResult
    const { league_id, team_id, enabled, mode } = await readDraftBody(req)
    if (typeof league_id !== 'string' || !isValidUUID(league_id)) return errorResponse('Valid league_id is required', 400)
    if (typeof team_id !== 'string' || !isValidUUID(team_id)) return errorResponse('Valid team_id is required', 400)
    if (enabled !== undefined && typeof enabled !== 'boolean') return errorResponse('enabled must be true or false', 400)
    if (mode !== undefined && !MODES.includes(mode as string)) return errorResponse('Unknown auto-draft mode', 400)
    if (enabled === undefined && mode === undefined) return errorResponse('Nothing to change', 400)

    const service = createServiceClient()
    const throttled = await throttleUser('auto_draft_switch', user.id, log, service)
    if (throttled) return throttled
    const { data, error } = await service.rpc('set_auto_draft', {
      p_league_id: league_id, p_team_id: team_id, p_actor: user.id, p_enabled: enabled ?? null, p_mode: mode ?? null,
    })
    throwDraftRpcError(error)
    if (data.enabled) startAutoDraft(service, league_id)
    startDraftLiveActivitySync(service, league_id)
    // `mode` stays out: the caller may be the commissioner, who never sees it.
    return jsonResponse({ team_id: data.team_id, enabled: data.enabled, set_by: data.set_by })
  } catch (error) {
    if (error instanceof DraftSubmissionError) return errorResponse(error.message, error.status)
    return internalErrorResponse(error, log)
  }
})
