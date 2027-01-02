/**
 * What a player's draft Live Activity shows, as a pure function of the league's
 * draft (docs/IOS-LIVE-ACTIVITY-PLAN.md).
 *
 * The JSON shapes here are decoded on the phone by Swift's default `Codable`
 * (APNs gives the app no say in the decoder), so:
 *   - keys match the Swift property names exactly,
 *   - dates are `Date`'s default encoding: seconds since 1 Jan 2001 (a Double),
 *   - an absent optional is left out rather than sent as null.
 * The iOS app builds the same state from its own snapshot
 * (`DraftActivityState` in FantasyReelCore); both are pinned to the fixture in
 * `draft-live-activity-state.test.ts`, so a change here needs one there too.
 */

/** Seconds between the Unix epoch and Swift's reference date (1 Jan 2001). */
const SWIFT_REFERENCE_EPOCH = 978_307_200

export function swiftDate(iso: string | Date): number {
  const ms = typeof iso === 'string' ? Date.parse(iso) : iso.getTime()
  return Math.round(ms / 1000) - SWIFT_REFERENCE_EPOCH
}

export type DraftActivityStatus = 'waiting' | 'picking' | 'upNext' | 'onClock' | 'autoPicking' | 'done'
export type DraftActivityPhase = 'waiting' | 'draft' | 'counterpick' | 'done'

/** `DraftActivityAttributes`: fixed for the activity's life. */
export interface DraftActivityAttributes {
  leagueID: string
  leagueName: string
  teamName: string
}

/** `DraftActivityAttributes.ContentState`. */
export interface DraftActivityState {
  status: DraftActivityStatus
  phase: DraftActivityPhase
  /** One-based pick in the current phase; 0 while waiting and when done. */
  pickNumber: number
  totalPicks: number
  round: number
  /** Picks before yours: 0 on the clock, 1 up next. Absent when you have no turns left. */
  picksUntilYou?: number
  /** Display name of whoever is picking. */
  currentName?: string
  lastPickName?: string
  lastPickTitle?: string
  /** When the current turn began (the timer counts up from it). */
  turnStartedAt: number
  /** The commissioner's planned start, while waiting. */
  startsAt?: number
  /** Movies the player drafted, once done. */
  draftedCount?: number
}

export interface DraftMember {
  user_id: string
  team_id: string
  team_name: string
  display_name: string
  draft_order: number
  auto_draft: boolean
}

export interface DraftPickRow {
  team_id: string
  title: string
  at: string
}

export interface DraftLeagueSnapshot {
  league: {
    id: string
    name: string
    status: string
    draft_slots: number
    draft_counterpick_slots: number
    draft_start_date: string | null
  }
  /** Active participants. */
  members: DraftMember[]
  /** Draft picks, oldest first. */
  picks: DraftPickRow[]
  /** Draft-phase counterpicks (by the counterpicker's team), oldest first. */
  counterpicks: DraftPickRow[]
  /** When the current phase was first seen (the first turn's timer starts here). */
  phaseStartedAt: string
}

/** How long before a planned start the waiting activity appears. */
export const WAITING_LEAD_MS = 30 * 60_000

/** Snake order: which `draft_order` is on the clock for the `index`-th (0-based) turn. */
export function orderAt(index: number, teams: number, phase: 'draft' | 'counterpick'): number {
  const round = Math.floor(index / teams) + 1
  const pick = (index % teams) + 1
  const forward = phase === 'draft' ? round % 2 === 1 : round % 2 === 0
  return forward ? pick : teams - pick + 1
}

function picksUntil(index: number, total: number, teams: number, phase: 'draft' | 'counterpick', order: number): number | undefined {
  for (let k = 0; index + k < total; k++) {
    if (orderAt(index + k, teams, phase) === order) return k
  }
  return undefined
}

/**
 * The activity state for every member, or an empty map when the league has no
 * activity to show (setup without a start time soon, or no members).
 */
export function draftActivityStates(snapshot: DraftLeagueSnapshot, now: Date = new Date()): Map<string, DraftActivityState> {
  const { league, members } = snapshot
  const states = new Map<string, DraftActivityState>()
  const teams = members.length
  if (teams === 0) return states
  const byTeam = new Map(members.map((m) => [m.team_id, m]))

  if (league.status === 'setup') {
    if (!league.draft_start_date) return states
    const start = Date.parse(league.draft_start_date)
    if (start - now.getTime() > WAITING_LEAD_MS) return states
    const totalPicks = teams * Math.max(league.draft_slots, 0)
    for (const m of members) {
      states.set(m.user_id, {
        status: 'waiting', phase: 'waiting', pickNumber: 0, totalPicks, round: 0,
        picksUntilYou: m.draft_order - 1,
        // Fixed, so the state only changes when something visible does (the
        // widget counts down to startsAt itself).
        turnStartedAt: swiftDate(league.draft_start_date), startsAt: swiftDate(league.draft_start_date),
      })
    }
    return states
  }

  if (league.status === 'drafting' || league.status === 'counterpicking') {
    const phase = league.status === 'drafting' ? 'draft' : 'counterpick'
    const made = phase === 'draft' ? snapshot.picks : snapshot.counterpicks
    const rounds = Math.max(phase === 'draft' ? league.draft_slots : league.draft_counterpick_slots, 0)
    const totalPicks = teams * rounds
    const index = made.length
    const last = made.at(-1)
    const current = index < totalPicks ? members.find((m) => m.draft_order === orderAt(index, teams, phase)) : undefined
    const base = {
      phase, totalPicks,
      pickNumber: Math.min(index + 1, totalPicks),
      round: Math.min(Math.floor(index / teams) + 1, rounds),
      turnStartedAt: swiftDate(last?.at ?? snapshot.phaseStartedAt),
      ...(current ? { currentName: current.display_name } : {}),
      ...(last ? { lastPickName: byTeam.get(last.team_id)?.display_name ?? 'A former member', lastPickTitle: last.title } : {}),
    } as const
    for (const m of members) {
      const until = picksUntil(index, totalPicks, teams, phase, m.draft_order)
      const status: DraftActivityStatus = until === 0 ? (m.auto_draft ? 'autoPicking' : 'onClock') : until === 1 ? 'upNext' : 'picking'
      states.set(m.user_id, { status, ...base, ...(until === undefined ? {} : { picksUntilYou: until }) })
    }
    return states
  }

  // The draft is over (active or completed): the summary.
  for (const m of members) {
    states.set(m.user_id, {
      status: 'done', phase: 'done', pickNumber: 0, totalPicks: snapshot.picks.length, round: 0,
      turnStartedAt: swiftDate(snapshot.picks.at(-1)?.at ?? snapshot.phaseStartedAt),
      draftedCount: snapshot.picks.filter((p) => p.team_id === m.team_id).length,
    })
  }
  return states
}

/** Whether an update deserves priority 10: the player's turn is here or next. */
export function isUrgent(state: DraftActivityState): boolean {
  return state.status === 'upNext' || state.status === 'onClock'
}

/**
 * The Dynamic Island shows the activity with the highest score, so the league
 * where your turn is closest wins.
 */
export function relevanceScore(state: DraftActivityState): number {
  if (state.picksUntilYou === undefined || state.phase === 'done') return 10
  return Math.max(20, 100 - state.picksUntilYou * 5)
}
