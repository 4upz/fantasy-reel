/**
 * Draft Live Activities on iOS (docs/IOS-LIVE-ACTIVITY-PLAN.md): keeps every
 * player's Lock Screen / Dynamic Island activity in step with their league's
 * draft through ActivityKit pushes.
 *
 * It is state-based, not event-based: `syncDraftLiveActivities` reads the
 * draft as it is now, computes what each player's activity should show
 * (`draftActivityStates`) and pushes only what changed since the last push to
 * that activity. So a missed or doubled call costs nothing, and the
 * every-minute `sync-draft-live-activities` cron is a complete backstop for the
 * immediate runs draft mutations start (`startDraftLiveActivitySync`).
 *
 * The app never starts an activity itself. The server starts one with a
 * push-to-start: shortly before a planned start, when the draft begins, and
 * when a player is on the clock with no live activity (iOS ends one after 8
 * hours, and drafts can run for days), and not after a swipe-away the app
 * reports (it can only see one while it runs; otherwise the next turn restarts it). Each start is recorded once per key in
 * `live_activity_starts`, so nobody is started twice for the same moment.
 *
 * Gated by the `draft_live_activity` flag (series-scoped) and the player's
 * `push_preferences.draft_live_activity` switch. Turning either off ends the
 * activities at once.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { createLogger, serializeError } from './logger.ts'
import { mapConcurrent } from './concurrency.ts'
import { asFlagClient, flagAllowsSeries, getFlag } from './feature-flags.ts'
import {
  type ApnsCredentials,
  type ApnsTarget,
  type ApnsTokenSigner,
  apnsCredentialsFromEnv,
  postToApns,
  SEND_TIMEOUT_MS,
  type SendResult,
  signerFor,
} from './push-notifications.ts'
import {
  type DraftActivityAttributes,
  type DraftActivityState,
  type DraftLeagueSnapshot,
  type DraftMember,
  draftActivityStates,
  isUrgent,
  relevanceScore,
  swiftDate,
  WAITING_LEAD_MS,
} from './draft-live-activity-state.ts'

const log = createLogger('shared/draft-live-activity')

export const FLAG_KEY = 'draft_live_activity'
/** The Swift type name; push-to-start payloads must name it exactly. */
export const ATTRIBUTES_TYPE = 'DraftActivityAttributes'
/** iOS ends an activity after 8 hours; past this we treat it as gone and may start another. */
export const LIVE_FOR_MS = 7.5 * 60 * 60_000
/** Tokens of activities older than this are dead and deleted. */
export const TOKEN_TTL_MS = 8 * 60 * 60_000
/** A finished draft's summary stays on the Lock Screen this long. */
const DONE_DISMISS_SECONDS = 60 * 60

const CONCURRENCY = 10

// ============================================================================
// Reading the draft
// ============================================================================

interface ActivityToken {
  id: string
  user_id: string
  league_id: string
  token: string
  environment: 'sandbox' | 'production'
  bundle_id: string
  started_at: string
  last_state: string | null
}

interface StartToken {
  user_id: string
  token: string
  environment: 'sandbox' | 'production'
  bundle_id: string
  device_token: string | null
}

interface LeagueRow {
  id: string
  name: string
  status: string
  series_id: string | null
  draft_slots: number | null
  draft_counterpick_slots: number | null
  draft_start_date: string | null
  /** The phase's start, as get_auto_draft_turn reads it: the last change to the league row. */
  updated_at: string
}

async function must<T>(query: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await query
  if (error) throw error
  return data as T
}

export async function loadDraftSnapshot(client: SupabaseClient, league: LeagueRow): Promise<DraftLeagueSnapshot> {
  const participants = await must(client.from('league_participants')
    .select('user_id, draft_order, teams(id, name)')
    .eq('league_id', league.id).eq('status', 'active')) as {
      user_id: string; draft_order: number | null; teams: { id: string; name: string } | { id: string; name: string }[] | null
    }[]
  const userIds = participants.map((p) => p.user_id)
  const [profiles, autoDraft, picks, counterpicks] = await Promise.all([
    userIds.length ? must(client.from('profiles').select('user_id, display_name').in('user_id', userIds)) : [],
    must(client.from('team_auto_draft').select('team_id, enabled').eq('league_id', league.id)),
    must(client.from('draft_picks').select('team_id, picked_at, movies(title)').eq('league_id', league.id)
      .order('round').order('pick_number')),
    must(client.from('counterpicks').select('counterpicker_team_id, created_at, movies(title)')
      .eq('league_id', league.id).eq('phase', 'draft').order('pick_order')),
  ]) as unknown as [
    { user_id: string; display_name: string | null }[],
    { team_id: string; enabled: boolean }[],
    { team_id: string; picked_at: string; movies: { title: string } | null }[],
    { counterpicker_team_id: string; created_at: string; movies: { title: string } | null }[],
  ]
  const names = new Map(profiles.map((p) => [p.user_id, p.display_name ?? 'A player']))
  const auto = new Set(autoDraft.filter((a) => a.enabled).map((a) => a.team_id))
  const members: DraftMember[] = participants.flatMap((p) => {
    const team = Array.isArray(p.teams) ? p.teams[0] : p.teams
    if (!team || p.draft_order == null) return []
    return [{
      user_id: p.user_id, team_id: team.id, team_name: team.name, display_name: names.get(p.user_id) ?? 'A player',
      draft_order: p.draft_order, auto_draft: auto.has(team.id),
    }]
  })
  return {
    league: {
      id: league.id, name: league.name, status: league.status,
      draft_slots: league.draft_slots ?? 0, draft_counterpick_slots: league.draft_counterpick_slots ?? 0,
      draft_start_date: league.draft_start_date,
    },
    members,
    picks: picks.map((p) => ({ team_id: p.team_id, title: p.movies?.title ?? 'a movie', at: p.picked_at })),
    counterpicks: counterpicks.map((c) => ({ team_id: c.counterpicker_team_id, title: c.movies?.title ?? 'a movie', at: c.created_at })),
    phaseStartedAt: league.updated_at,
  }
}

// ============================================================================
// Payloads
// ============================================================================

export type ActivityEvent =
  | { kind: 'update'; state: DraftActivityState }
  | { kind: 'end'; state: DraftActivityState; dismissAt: number }
  | { kind: 'start'; state: DraftActivityState; attributes: DraftActivityAttributes; alert: { title: string; body: string } }

export function buildActivityPayload(event: ActivityEvent, nowMs: number): Record<string, unknown> {
  const aps: Record<string, unknown> = {
    timestamp: Math.floor(nowMs / 1000),
    event: event.kind,
    'content-state': event.state,
    'relevance-score': relevanceScore(event.state),
  }
  if (event.kind === 'end') aps['dismissal-date'] = event.dismissAt
  if (event.kind === 'start') {
    aps['attributes-type'] = ATTRIBUTES_TYPE
    aps.attributes = event.attributes
    aps['input-push-token'] = 1
    aps.alert = { title: event.alert.title, body: event.alert.body, sound: 'default' }
  }
  return { aps }
}

export function startAlert(state: DraftActivityState, leagueName: string): { title: string; body: string } {
  switch (state.status) {
    case 'waiting': return { title: 'The draft starts soon', body: `${leagueName} drafts in a few minutes.` }
    case 'upNext': return { title: 'You\'re up next', body: `Your pick in ${leagueName} is next.` }
    case 'onClock': return { title: 'You\'re on the clock', body: `It's your pick in ${leagueName}.` }
    default: return {
      title: state.phase === 'counterpick' ? 'The counterpick round has started' : 'The draft has started',
      body: `Follow ${leagueName} from your Lock Screen.`,
    }
  }
}

export function sendActivityPush(
  target: ApnsTarget & { bundle_id: string },
  event: ActivityEvent,
  signer: ApnsTokenSigner,
  fetchImpl: typeof fetch = fetch,
  nowMs = Date.now(),
  timeoutMs?: number,
): Promise<SendResult> {
  // Ordinary picks go at 5, outside Apple's budget. The player's own turn, the
  // start alert and the end go at 10 so they land right away.
  const urgent = event.kind !== 'update' || isUrgent(event.state)
  return postToApns(target, {
    'apns-topic': `${target.bundle_id}.push-type.liveactivity`,
    'apns-push-type': 'liveactivity',
    'apns-priority': urgent ? '10' : '5',
    'apns-expiration': String(Math.floor(nowMs / 1000) + 60 * 60),
  }, buildActivityPayload(event, nowMs), signer, fetchImpl, timeoutMs)
}

// ============================================================================
// Sync
// ============================================================================

export interface SyncSummary {
  updated: number
  ended: number
  started: number
  failed: number
  /** Leagues left for the next run when this one ran out of time. */
  deferred: number
  errors: string[]
}

export interface SyncOptions {
  fetchImpl?: typeof fetch
  now?: Date
  signer?: ApnsTokenSigner
  /** Epoch ms after which no new push starts; what's left waits for the next run. */
  deadline?: number
}

/** The cron's budget inside the proxy's 55 s abort, so runs never overlap. */
export const CRON_RUN_BUDGET_MS = 40_000
/** Below this, a push isn't started: it couldn't finish before the deadline. */
const MIN_SEND_MS = 1_000

function emptySummary(): SyncSummary {
  return { updated: 0, ended: 0, started: 0, failed: 0, deferred: 0, errors: [] }
}

function addSummary(into: SyncSummary, from: SyncSummary): void {
  into.updated += from.updated
  into.ended += from.ended
  into.started += from.started
  into.failed += from.failed
  into.deferred += from.deferred
  into.errors.push(...from.errors)
}

/**
 * The key that makes a push-to-start happen once per moment. Starts are rare on
 * purpose, since each one alerts: shortly before the draft, when a phase
 * begins, and when the player is on the clock with no activity running (the
 * one that iOS ended after 8 hours). That last alert replaces the usual
 * "your turn" push on that phone (`skip_draft_turn_pushes`), so it alerts once.
 */
export function startKey(state: DraftActivityState, startsAt: string | null): string | null {
  if (state.status === 'waiting') return `waiting:${startsAt}`
  if (state.status === 'onClock') return `${state.phase}:turn:${state.pickNumber}`
  if (state.pickNumber === 1 && state.status !== 'done') return `${state.phase}:start`
  return null
}

/** Set by `dismiss_live_activity` when the player swipes the activity away. */
const DISMISSED_KEY = 'dismissed'

async function deleteTokens(client: SupabaseClient, ids: string[]): Promise<void> {
  if (ids.length) await must(client.from('live_activity_tokens').delete().in('id', ids))
}

/** Brings every activity of one league in line with its draft. */
export async function syncDraftLiveActivities(
  client: SupabaseClient,
  leagueId: string,
  credentials: ApnsCredentials | null = apnsCredentialsFromEnv(),
  options: SyncOptions = {},
): Promise<SyncSummary> {
  const summary = emptySummary()
  if (!credentials) return summary
  const now = options.now ?? new Date()
  const nowMs = now.getTime()
  const signer = options.signer ?? signerFor(credentials)
  const deadline = options.deadline ?? Infinity
  // A push is only started with time to finish; a skipped one keeps its old
  // last_state, so the next run sends it.
  const timeLeft = () => deadline - Date.now()
  const send = (target: Parameters<typeof sendActivityPush>[0], event: ActivityEvent) =>
    sendActivityPush(target, event, signer, options.fetchImpl, nowMs, Math.min(SEND_TIMEOUT_MS, timeLeft()))

  const [league, tokens, flag] = await Promise.all([
    must(client.from('leagues')
      .select('id, name, status, series_id, draft_slots, draft_counterpick_slots, draft_start_date, updated_at')
      .eq('id', leagueId).maybeSingle()),
    must(client.from('live_activity_tokens')
      .select('id, user_id, league_id, token, environment, bundle_id, started_at, last_state')
      .eq('league_id', leagueId)),
    getFlag(asFlagClient(client), FLAG_KEY),
  ]) as [LeagueRow | null, ActivityToken[], Awaited<ReturnType<typeof getFlag>>]

  // Activities iOS has already ended: forget them.
  const dead = tokens.filter((t) => nowMs - Date.parse(t.started_at) > TOKEN_TTL_MS)
  await deleteTokens(client, dead.map((t) => t.id))
  const live = tokens.filter((t) => !dead.includes(t))

  const flagOn = league != null && flagAllowsSeries(flag, league.series_id)
  // Most players aren't on iPhone: skip reading the draft when nobody here
  // has an activity running or a phone that could start one.
  const reachable = live.length > 0 || (flagOn && await anyMemberCanStart(client, leagueId))
  const snapshot = league && flagOn && reachable ? await loadDraftSnapshot(client, league) : null
  const states = snapshot ? draftActivityStates(snapshot, now) : new Map<string, DraftActivityState>()
  const switchedOff = await playersWithSwitchOff(client, [...new Set([...live.map((t) => t.user_id), ...states.keys()])])

  // 1. Update or end every running activity.
  const gone: string[] = []
  const outcomes = await mapConcurrent(live, CONCURRENCY, async (token) => {
    const state = switchedOff.has(token.user_id) ? undefined : states.get(token.user_id)
    let event: ActivityEvent
    let json: string | undefined
    if (!state) {
      // Left the league, switched off, flag off, or the draft went back to setup.
      event = { kind: 'end', state: JSON.parse(token.last_state ?? 'null') ?? doneState(now), dismissAt: 0 }
    } else if (state.status === 'done') {
      event = { kind: 'end', state, dismissAt: Math.floor(nowMs / 1000) + DONE_DISMISS_SECONDS }
    } else {
      json = JSON.stringify(state)
      if (json === token.last_state) return null
      event = { kind: 'update', state }
    }
    if (timeLeft() < MIN_SEND_MS) return null
    const result = await send(token, event)
    if (result.outcome === 'sent' && json) {
      await must(client.from('live_activity_tokens').update({ last_state: json }).eq('id', token.id))
    }
    if (result.outcome === 'unregistered' || (event.kind === 'end' && result.outcome !== 'retry')) gone.push(token.id)
    return { kind: event.kind, ...result }
  })
  await deleteTokens(client, gone)
  for (const o of outcomes) {
    if (!o) continue
    if (o.outcome === 'sent') o.kind === 'end' ? summary.ended++ : summary.updated++
    else if (o.outcome === 'failed') {
      summary.failed++
      summary.errors.push(`live activity ${o.kind}: ${o.error ?? o.outcome}`)
    }
  }

  // 2. Start activities for players who should have one and don't.
  if (snapshot && league) {
    const recent = new Set(live.filter((t) => nowMs - Date.parse(t.started_at) < LIVE_FOR_MS).map((t) => t.user_id))
    const due = [...states].flatMap(([userId, state]) => {
      const key = startKey(state, league.draft_start_date)
      return key && !recent.has(userId) && !switchedOff.has(userId) ? [{ userId, state, key }] : []
    })
    // A player who swiped this draft's activity away gets no new one.
    const dismissed = due.length
      ? new Set((await must(client.from('live_activity_starts').select('user_id')
        .eq('league_id', league.id).eq('key', DISMISSED_KEY).in('user_id', due.map((w) => w.userId))) as { user_id: string }[])
        .map((r) => r.user_id))
      : new Set<string>()
    const wanted = due.filter((w) => !dismissed.has(w.userId))
    if (wanted.length) {
      const startTokens = await must(client.from('live_activity_start_tokens')
        .select('user_id, token, environment, bundle_id, device_token').in('user_id', wanted.map((w) => w.userId))) as StartToken[]
      const memberByUser = new Map(snapshot.members.map((m) => [m.user_id, m]))
      await mapConcurrent(wanted, CONCURRENCY, async ({ userId, state, key }) => {
        const targets = startTokens.filter((t) => t.user_id === userId)
        if (!targets.length || timeLeft() < MIN_SEND_MS) return
        const { data: claimed, error } = await client.rpc('claim_live_activity_start', { p_user_id: userId, p_league_id: league.id, p_key: key })
        if (error) throw error
        if (!claimed) return
        const event: ActivityEvent = {
          kind: 'start', state, alert: startAlert(state, league.name),
          attributes: { leagueID: league.id, leagueName: league.name, teamName: memberByUser.get(userId)?.team_name ?? '' },
        }
        let sent = false
        const shownOn: string[] = []
        for (const target of targets) {
          const result = await send(target, event)
          if (result.outcome === 'sent') {
            sent = true
            summary.started++
            if (target.device_token) shownOn.push(target.device_token)
          }
          else if (result.outcome === 'unregistered') {
            await must(client.from('live_activity_start_tokens').delete().eq('token', target.token))
          } else if (result.outcome === 'failed') {
            summary.failed++
            summary.errors.push(`live activity start: ${result.error ?? result.outcome}`)
          }
        }
        // The start's alert said "your turn": don't say it twice on those phones.
        if (shownOn.length && state.status === 'onClock') {
          const { error: skipError } = await client.rpc('skip_draft_turn_pushes', {
            p_user_id: userId, p_league_id: league.id, p_device_tokens: shownOn,
          })
          if (skipError) log.warn('could not skip the your-turn push', { league_id: league.id, error: serializeError(skipError) })
        }
        // Nothing reached the phone: release the claim so the next run tries again.
        if (!sent) {
          await must(client.from('live_activity_starts').delete()
            .eq('user_id', userId).eq('league_id', league.id).eq('key', key))
        }
      })
    }
  }
  return summary
}

function doneState(now: Date): DraftActivityState {
  return { status: 'done', phase: 'done', pickNumber: 0, totalPicks: 0, round: 0, turnStartedAt: swiftDate(now) }
}

async function anyMemberCanStart(client: SupabaseClient, leagueId: string): Promise<boolean> {
  const members = await must(client.from('league_participants').select('user_id')
    .eq('league_id', leagueId).eq('status', 'active')) as { user_id: string }[]
  if (!members.length) return false
  const { count, error } = await client.from('live_activity_start_tokens').select('id', { count: 'exact', head: true })
    .in('user_id', members.map((m) => m.user_id))
  if (error) throw error
  return (count ?? 0) > 0
}

async function playersWithSwitchOff(client: SupabaseClient, userIds: string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set()
  const rows = await must(client.from('push_preferences').select('user_id').in('user_id', userIds)
    .eq('draft_live_activity', false)) as { user_id: string }[]
  return new Set(rows.map((r) => r.user_id))
}

/** Every league that may need a push: drafting now, about to, or with activities still running. */
export async function syncAllDraftLiveActivities(
  client: SupabaseClient,
  credentials: ApnsCredentials | null = apnsCredentialsFromEnv(),
  options: SyncOptions = {},
): Promise<SyncSummary> {
  const summary = emptySummary()
  if (!credentials) return summary
  const now = options.now ?? new Date()
  const soon = new Date(now.getTime() + WAITING_LEAD_MS).toISOString()
  // While the flag is off everywhere, only running activities need a visit (to end them).
  const flag = await getFlag(asFlagClient(client), FLAG_KEY)
  const [drafting, waiting, running] = !flag.enabled
    ? [[], [], await must(client.from('live_activity_tokens').select('league_id'))] as [{ id: string }[], { id: string }[], { league_id: string }[]]
    : await Promise.all([
      must(client.from('leagues').select('id').in('status', ['drafting', 'counterpicking'])),
      must(client.from('leagues').select('id').eq('status', 'setup').gte('draft_start_date', now.toISOString()).lte('draft_start_date', soon)),
      must(client.from('live_activity_tokens').select('league_id')),
    ]) as [{ id: string }[], { id: string }[], { league_id: string }[]]
  const ids = [...new Set([...drafting.map((l) => l.id), ...waiting.map((l) => l.id), ...running.map((t) => t.league_id)])]
  const deadline = options.deadline ?? Date.now() + CRON_RUN_BUDGET_MS
  await mapConcurrent(ids, 4, async (id) => {
    // Out of time: this league catches up next minute (the sync is state-based).
    if (Date.now() >= deadline - MIN_SEND_MS) {
      summary.deferred++
      return
    }
    try {
      addSummary(summary, await syncDraftLiveActivities(client, id, credentials, { ...options, now, deadline }))
    } catch (error) {
      log.error('Live activity sync failed', { league_id: id, error: serializeError(error) })
      summary.failed++
      summary.errors.push(`league ${id}: live activity sync failed`)
    }
  })
  return summary
}

/** Pushes a league's change right after the response is sent; the cron catches anything missed. */
export function startDraftLiveActivitySync(client: SupabaseClient, leagueId: string): void {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime
  if (!runtime?.waitUntil || !apnsCredentialsFromEnv()) return
  runtime.waitUntil(syncDraftLiveActivities(client, leagueId).catch((error) => {
    log.warn('live activity sync failed; the cron will retry', { league_id: leagueId, error: serializeError(error) })
  }))
}
