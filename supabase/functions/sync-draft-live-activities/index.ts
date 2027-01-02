/**
 * Cron backstop for draft Live Activities (Vercel Cron, every minute): brings
 * every drafting league's activities in line with its draft. Draft mutations
 * push their own change right away (`startDraftLiveActivitySync`); this catches
 * whatever that missed, starts waiting activities before a planned start, and
 * ends activities when the flag or a player's switch goes off.
 */
import { createServiceClient, errorResponse, handleCorsPreflightRequest, internalErrorResponse, isAuthorizedCronRequest, jsonResponse } from '../_shared/utils.ts'
import { createLogger } from '../_shared/logger.ts'
import { startJobRun } from '../_shared/job-runs.ts'
import { apnsCredentialsFromEnv } from '../_shared/push-notifications.ts'
import { syncAllDraftLiveActivities } from '../_shared/draft-live-activity.ts'

const log = createLogger('sync-draft-live-activities')
Deno.serve(async req => {
  const cors = handleCorsPreflightRequest(req)
  if (cors) return cors
  if (!isAuthorizedCronRequest(req)) return errorResponse('Forbidden', 403)
  const run = startJobRun('sync-draft-live-activities')
  let client: ReturnType<typeof createServiceClient> | undefined
  try {
    client = createServiceClient()
    const { updated, ended, started, failed, deferred, errors } = await syncAllDraftLiveActivities(client, apnsCredentialsFromEnv())
    const result = { processed: updated + ended + started, failed, errors, metadata: { updated, ended, started, deferred } }
    const job_status = await run.finish(client, result)
    return jsonResponse({ ...result, job_status })
  } catch (error) {
    if (client) await run.fail(client, error)
    return internalErrorResponse(error, log)
  }
})
