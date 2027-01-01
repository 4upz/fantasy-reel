/**
 * Plays any auto-draft turn that a run started by a pick did not get to: a run
 * that hit its time limit, a TMDb outage, or a lost isolate. Vercel Cron, every
 * minute.
 */
import {
  createServiceClient, errorResponse, handleCorsPreflightRequest, internalErrorResponse, isAuthorizedCronRequest, jsonResponse,
} from '../_shared/utils.ts'
import { createLogger, serializeError } from '../_shared/logger.ts'
import { startJobRun } from '../_shared/job-runs.ts'
import { RUN_BUDGET_MS, runAutoDraft } from '../_shared/auto-draft.ts'
import { mapConcurrent } from '../_shared/concurrency.ts'

const log = createLogger('process-auto-drafts')
/** Runs mostly wait out the pause between picks, so many fit side by side. */
const LEAGUES_AT_ONCE = 10

Deno.serve(async (req) => {
  const cors = handleCorsPreflightRequest(req)
  if (cors) return cors
  if (!isAuthorizedCronRequest(req)) return errorResponse('Forbidden', 403)
  const run = startJobRun('process-auto-drafts')
  let client: ReturnType<typeof createServiceClient> | undefined
  try {
    client = createServiceClient()
    const service = client
    const deadline = Date.now() + RUN_BUDGET_MS
    const { data, error } = await service.rpc('get_auto_draft_leagues')
    if (error) throw error
    const leagueIds = (data ?? []).map((row: { league_id: string }) => row.league_id) as string[]
    const errors: string[] = []
    const picks = await mapConcurrent(leagueIds, LEAGUES_AT_ONCE, async (leagueId) => {
      try {
        return await runAutoDraft(service, leagueId, log, { deadline })
      } catch (leagueError) {
        log.error('Auto-draft failed for league', { league_id: leagueId, error: serializeError(leagueError) })
        errors.push(`League ${leagueId} could not be auto-drafted`)
        return 0
      }
    })
    const result = { processed: leagueIds.length, failed: errors.length, errors }
    const metadata = { picks: picks.reduce((sum, count) => sum + count, 0) }
    const job_status = await run.finish(service, { ...result, metadata })
    return jsonResponse({ ...result, ...metadata, job_status })
  } catch (error) {
    if (client) await run.fail(client, error)
    return internalErrorResponse(error, log)
  }
})
