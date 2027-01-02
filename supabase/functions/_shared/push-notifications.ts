/**
 * Push delivery to the iOS app through Apple Push Notification service (O-01).
 *
 * Rows come from `push_outbox`, which a trigger fills on every `notifications`
 * insert for each of the recipient's phones whose category is switched on
 * (see 20261018120100_push_notifications.sql). This module leases a batch with
 * `claim_push_notifications`, sends each to APNs over HTTP/2 with a token-based
 * (.p8) provider JWT, and reports outcomes with `finish_push_notifications`.
 *
 * Needs three Edge Function secrets: APNS_KEY_P8 (the whole .p8 file),
 * APNS_KEY_ID and APNS_TEAM_ID. Without them the job does nothing, and queued
 * pushes are expired by the purge rather than sent late.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { fetchWithTimeout } from './http.ts'
import { createLogger, serializeError } from './logger.ts'
import { mapConcurrent } from './concurrency.ts'

const log = createLogger('shared/push-notifications')

// ============================================================================
// What a push looks like
// ============================================================================

/**
 * iOS interruption levels. Time sensitive breaks through Focus, so it is kept
 * for things the person has to act on soon; passive lands quietly in
 * Notification Center.
 */
export type InterruptionLevel = 'passive' | 'active' | 'time-sensitive'

const TIME_SENSITIVE = new Set(['draft_turn', 'outbid', 'trade_proposed', 'trade_countered', 'trade_review'])
const PASSIVE = new Set(['pickup_available', 'league_movie_scored'])

export function interruptionLevel(type: string): InterruptionLevel {
  if (TIME_SENSITIVE.has(type)) return 'time-sensitive'
  if (PASSIVE.has(type)) return 'passive'
  return 'active'
}

/** A leased `push_outbox` row, as `claim_push_notifications` returns it. */
export interface ClaimedPush {
  id: string
  lease_token: string
  attempts: number
  notification_id: string
  type: string
  title: string
  body: string
  league_id: string | null
  data: Record<string, unknown> | null
  created_at: string
  token: string
  environment: 'sandbox' | 'production'
  bundle_id: string
  badge: number
}

/**
 * APNs payload: alert, badge, and grouping per league. The app decides where a
 * tap goes from `type` and `league_id`, exactly as a tap in its inbox does.
 */
/** APNs refuses a payload over 4 KB; these keep any notification well under it. */
const MAX_TITLE = 200
const MAX_BODY = 1000

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

export function buildPayload(push: ClaimedPush): Record<string, unknown> {
  const level = interruptionLevel(push.type)
  return {
    aps: {
      alert: { title: clip(push.title, MAX_TITLE), body: clip(push.body, MAX_BODY) },
      badge: push.badge,
      ...(level === 'passive' ? {} : { sound: 'default' }),
      'interruption-level': level,
      'thread-id': push.league_id ?? 'account',
    },
    notification_id: push.notification_id,
    type: push.type,
    league_id: push.league_id,
  }
}

// ============================================================================
// APNs
// ============================================================================

export interface ApnsCredentials {
  keyP8: string
  keyId: string
  teamId: string
}

export function apnsCredentialsFromEnv(env: { get(key: string): string | undefined } = Deno.env): ApnsCredentials | null {
  const keyP8 = env.get('APNS_KEY_P8')?.trim()
  const keyId = env.get('APNS_KEY_ID')?.trim()
  const teamId = env.get('APNS_TEAM_ID')?.trim()
  return keyP8 && keyId && teamId ? { keyP8, keyId, teamId } : null
}

function base64url(bytes: Uint8Array | string): string {
  const raw = typeof bytes === 'string' ? bytes : String.fromCharCode(...bytes)
  return btoa(raw).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

function pemToPkcs8(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '')
  return Uint8Array.from(atob(body), (c) => c.charCodeAt(0))
}

/**
 * The provider token. Apple refuses one older than an hour and answers
 * `TooManyProviderTokenUpdates` to refreshing more than every 20 minutes, so
 * it is reused for 50 minutes: across a run's concurrent sends (the signing
 * itself is shared) and across runs while the isolate lives (`signerFor`).
 */
export class ApnsTokenSigner {
  private cached: { jwt: Promise<string>; issuedAt: number } | null = null
  private key: Promise<CryptoKey> | null = null

  constructor(private readonly credentials: ApnsCredentials, private readonly now: () => number = Date.now) {}

  token(): Promise<string> {
    const nowMs = this.now()
    if (this.cached && nowMs - this.cached.issuedAt < 50 * 60_000) return this.cached.jwt
    const jwt = this.sign(nowMs)
    const entry = { jwt, issuedAt: nowMs }
    this.cached = entry
    // A failed signing isn't kept: the next send tries again.
    jwt.catch(() => {
      if (this.cached === entry) this.cached = null
    })
    return jwt
  }

  /**
   * Apple said `jwt` is invalid or expired: sign a new one next time. A
   * rejection of an older token (one already replaced) changes nothing, so a
   * burst of 403s signs once.
   */
  async reset(jwt: string): Promise<void> {
    const entry = this.cached
    if (entry && (await entry.jwt.catch(() => null)) === jwt && this.cached === entry) this.cached = null
  }

  private async sign(nowMs: number): Promise<string> {
    this.key ??= crypto.subtle.importKey(
      'pkcs8',
      pemToPkcs8(this.credentials.keyP8),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign'],
    )
    const header = base64url(JSON.stringify({ alg: 'ES256', kid: this.credentials.keyId }))
    const claims = base64url(JSON.stringify({ iss: this.credentials.teamId, iat: Math.floor(nowMs / 1000) }))
    const signingInput = `${header}.${claims}`
    // WebCrypto returns the raw r||s signature JWS expects.
    const signature = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      await this.key,
      new TextEncoder().encode(signingInput),
    )
    return `${signingInput}.${base64url(new Uint8Array(signature))}`
  }
}

const signers = new Map<string, ApnsTokenSigner>()

/** One signer per key for the life of the isolate, so warm runs reuse the token. */
export function signerFor(credentials: ApnsCredentials): ApnsTokenSigner {
  const id = `${credentials.teamId}:${credentials.keyId}:${credentials.keyP8.length}`
  let signer = signers.get(id)
  if (!signer) {
    signer = new ApnsTokenSigner(credentials)
    signers.set(id, signer)
  }
  return signer
}

/** `unsent`: the run ran out of time before trying it (see `finish_push_notifications`). */
export type PushOutcome = 'sent' | 'retry' | 'failed' | 'unregistered' | 'unsent'

/**
 * Turns an APNs response into an outbox outcome. A dead token (410, or a
 * 400 BadDeviceToken) deletes the device; a token minted for another app or
 * environment is dead to us too. Throttling, provider-token trouble and
 * Apple's own errors are retried.
 */
export function classifyApnsResponse(status: number, reason: string | undefined): PushOutcome {
  if (status === 200) return 'sent'
  if (status === 410) return 'unregistered'
  if (status === 400 && (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic')) return 'unregistered'
  if (status === 403 || status === 429 || status >= 500) return 'retry'
  return 'failed'
}

const APNS_HOSTS = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
} as const

export interface SendResult {
  outcome: PushOutcome
  error?: string
}

export const SEND_TIMEOUT_MS = 10_000

/** Where a push goes: the device token and its APNs environment. */
export interface ApnsTarget {
  token: string
  environment: 'sandbox' | 'production'
}

/**
 * One request to APNs, shared by alert pushes and Live Activity pushes: signs,
 * posts, refreshes a provider token Apple rejected, and classifies the answer.
 */
export async function postToApns(
  target: ApnsTarget,
  headers: Record<string, string>,
  payload: unknown,
  signer: ApnsTokenSigner,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = SEND_TIMEOUT_MS,
): Promise<SendResult> {
  let response: Response
  let jwt: string
  try {
    jwt = await signer.token()
    response = await fetchWithTimeout(
      `${APNS_HOSTS[target.environment]}/3/device/${target.token}`,
      {
        method: 'POST',
        headers: { authorization: `bearer ${jwt}`, 'content-type': 'application/json', ...headers },
        body: JSON.stringify(payload),
      },
      timeoutMs,
      fetchImpl,
    )
  } catch (error) {
    return { outcome: 'retry', error: error instanceof Error ? error.name : 'network error' }
  }

  if (response.status === 200) {
    await response.body?.cancel()
    return { outcome: 'sent' }
  }
  let reason: string | undefined
  try {
    reason = ((await response.json()) as { reason?: string }).reason
  } catch {
    reason = undefined
  }
  if (response.status === 403 && (reason === 'ExpiredProviderToken' || reason === 'InvalidProviderToken')) {
    await signer.reset(jwt)
  }
  // Only Apple's reason code is stored: never the token or the payload.
  return { outcome: classifyApnsResponse(response.status, reason), error: `${response.status} ${reason ?? ''}`.trim() }
}

export function sendToApns(
  push: ClaimedPush,
  signer: ApnsTokenSigner,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = SEND_TIMEOUT_MS,
): Promise<SendResult> {
  const level = interruptionLevel(push.type)
  return postToApns(push, {
    'apns-topic': push.bundle_id,
    'apns-push-type': 'alert',
    // Passive pushes may be batched to save the battery.
    'apns-priority': level === 'passive' ? '5' : '10',
    // A push nobody saw within a day is old news.
    'apns-expiration': String(Math.floor(Date.now() / 1000) + 24 * 60 * 60),
    'apns-collapse-id': push.notification_id,
  }, buildPayload(push), signer, fetchImpl, timeoutMs)
}

// ============================================================================
// The job
// ============================================================================

export interface PushRunSummary {
  processed: number
  failed: number
  errors: string[]
  metadata: Record<string, unknown>
}

const BATCH_SIZE = 200
/** Below the cron proxy's 55 s abort, and well inside the claim's 2-minute lease. */
const RUN_DEADLINE_MS = 40_000
/** `finish_push_notifications` fails a retry after this many attempts. */
const MAX_ATTEMPTS = 5
const CONCURRENCY = 20

export async function sendPushNotifications(
  client: SupabaseClient,
  credentials: ApnsCredentials | null,
  options: { fetchImpl?: typeof fetch; deadlineMs?: number; signer?: ApnsTokenSigner } = {},
): Promise<PushRunSummary> {
  const summary: PushRunSummary = { processed: 0, failed: 0, errors: [], metadata: { sent: 0, unregistered: 0, retried: 0, unsent: 0 } }
  if (!credentials) {
    summary.metadata.skipped = 'apns_not_configured'
    return summary
  }
  const signer = options.signer ?? signerFor(credentials)
  const deadline = Date.now() + (options.deadlineMs ?? RUN_DEADLINE_MS)
  const counts = summary.metadata as Record<string, number>

  while (Date.now() < deadline) {
    const { data, error } = await client.rpc('claim_push_notifications', { p_limit: BATCH_SIZE })
    if (error) throw error
    const pushes = (data ?? []) as ClaimedPush[]
    if (pushes.length === 0) break

    // A claimed batch must finish inside the deadline too, or a stalled APNs
    // connection would outlast the lease and the next run would send these
    // again. Whatever isn't started in time goes back unspent.
    const results = await mapConcurrent(pushes, CONCURRENCY, async (push): Promise<SendResult> => {
      const remaining = deadline - Date.now()
      if (remaining <= 0) return { outcome: 'unsent' }
      try {
        return await sendToApns(push, signer, options.fetchImpl, Math.min(SEND_TIMEOUT_MS, remaining))
      } catch (error) {
        log.error('Push send failed', { outbox_id: push.id, error: serializeError(error) })
        return { outcome: 'retry', error: 'send failed' } as SendResult
      }
    })

    const { error: finishError } = await client.rpc('finish_push_notifications', {
      p_results: pushes.map((push, i) => ({
        id: push.id,
        lease_token: push.lease_token,
        outcome: results[i].outcome,
        error: results[i].error ?? null,
      })),
    })
    if (finishError) throw finishError

    pushes.forEach((push, i) => {
      const { outcome, error } = results[i]
      if (outcome === 'unsent') {
        counts.unsent++
        return
      }
      summary.processed++
      if (outcome === 'sent') counts.sent++
      else if (outcome === 'unregistered') counts.unregistered++
      else if (outcome === 'retry' && push.attempts < MAX_ATTEMPTS) counts.retried++
      else {
        // Only a push that is given up on degrades the run (and alerts ops);
        // an APNs hiccup that a retry absorbs doesn't.
        summary.failed++
        summary.errors.push(`${push.type} ${push.id}: ${error ?? outcome}`)
      }
    })

    if (pushes.length < BATCH_SIZE) break
  }
  return summary
}
