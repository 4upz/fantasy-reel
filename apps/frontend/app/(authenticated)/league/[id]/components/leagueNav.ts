import type { League, LeagueStatus } from '@/types'

export interface LeagueTab {
  name: string
  href: string
  badge?: number
  /** Still reachable, but no longer a primary destination - see TAB_DEMOTED_IN. */
  secondary?: boolean
}

const ALL_STATUSES: LeagueStatus[] = ['setup', 'drafting', 'counterpicking', 'active', 'completed']

export const TAB_VISIBILITY: Record<string, Set<LeagueStatus>> = {
  Overview: new Set(ALL_STATUSES),
  Standings: new Set(['active', 'completed']),
  Draft: new Set(ALL_STATUSES),
  Bidding: new Set(['active']),
  Trading: new Set(['active']),
  Roster: new Set(ALL_STATUSES),
  History: new Set(ALL_STATUSES),
  Settings: new Set(ALL_STATUSES),
}

/**
 * Statuses in which a tab stays reachable but stops being a primary destination.
 * Visibility and prominence are separate axes: a demoted tab is still in the list,
 * it just sorts to the end of the desktop strip and drops into the mobile "More"
 * sheet.
 *
 * Draft keeps its slot through counterpicking, because the board still runs that
 * round. It only steps aside once the league is playing out its season, where it
 * is a record of what happened rather than somewhere you go to act.
 */
const TAB_DEMOTED_IN: Record<string, Set<LeagueStatus>> = {
  Draft: new Set(['active', 'completed']),
}

/**
 * Slides demoted tabs to the end of the run, ahead of Settings. Far enough right
 * to read as an afterthought, but still part of the row - pulling one out to its
 * own right-aligned position made it a focal point again.
 */
function orderDemotedLast(tabs: LeagueTab[]): LeagueTab[] {
  const demoted = tabs.filter((tab) => tab.secondary)
  if (demoted.length === 0) return tabs

  const rest = tabs.filter((tab) => !tab.secondary)
  const settingsIndex = rest.findIndex((tab) => tab.name === 'Settings')
  const insertAt = settingsIndex === -1 ? rest.length : settingsIndex

  return [...rest.slice(0, insertAt), ...demoted, ...rest.slice(insertAt)]
}

/**
 * Tabs the league's current status makes reachable, in canonical order.
 *
 * `seasonCount` is the only input that is not about this season: History has
 * nothing to show until a series has a second season, so the tab appears only
 * then. It is always secondary - it sorts before Settings on desktop and drops
 * into the mobile More sheet, rather than competing with Standings for a bar
 * slot.
 */
export function getVisibleTabs(
  league: League,
  isOwner: boolean,
  outbidCount: number,
  seasonCount = 1
): LeagueTab[] {
  const baseUrl = `/league/${league.id}`

  const allTabs: LeagueTab[] = [
    { name: 'Overview', href: `${baseUrl}/dashboard` },
    { name: 'Standings', href: `${baseUrl}/standings` },
    { name: 'Draft', href: `${baseUrl}/draft` },
    { name: 'Bidding', href: `${baseUrl}/bidding`, badge: outbidCount > 0 ? outbidCount : undefined },
    { name: 'Trading', href: `${baseUrl}/trading` },
    { name: 'Roster', href: `${baseUrl}/roster` },
    ...(seasonCount > 1 ? [{ name: 'History', href: `${baseUrl}/history`, secondary: true }] : []),
    ...(isOwner ? [{ name: 'Settings', href: `${baseUrl}/settings` }] : []),
  ]

  const visible = allTabs
    .filter((tab) => TAB_VISIBILITY[tab.name]?.has(league.status))
    // The page sends everyone away while the commissioner has trading off.
    .filter((tab) => tab.name !== 'Trading' || league.trades_enabled)
    .map((tab) => (TAB_DEMOTED_IN[tab.name]?.has(league.status) ? { ...tab, secondary: true } : tab))

  return orderDemotedLast(visible)
}

export function isTabActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`)
}

/**
 * The four the bottom bar shows by name; anything else falls into "More". Draft
 * only claims its slot while it is a primary tab, so during the season Roster
 * inherits it - the page you actually check once movies start scoring.
 */
const BAR_SLOTS = ['Overview', 'Standings', 'Draft', 'Roster']
const MAX_BAR_TABS = 4

const isBarSlot = (tab: LeagueTab): boolean => BAR_SLOTS.includes(tab.name) && !tab.secondary

/**
 * Splits the visible tabs into the bar and the "More" sheet. When the league's
 * status hides one of the four named slots, a tab is promoted out of the sheet
 * to fill it - so the bar stays a full row and nothing reachable is buried.
 * Demoted tabs are skipped when promoting; putting one back on the bar would
 * undo the demotion.
 */
export function splitTabsForBottomBar(tabs: LeagueTab[]): { barTabs: LeagueTab[]; moreTabs: LeagueTab[] } {
  const barTabs = tabs.filter(isBarSlot)
  const moreTabs = tabs.filter((tab) => !isBarSlot(tab))

  while (barTabs.length < MAX_BAR_TABS) {
    const promotable = moreTabs.findIndex((tab) => !tab.secondary)
    if (promotable === -1) break
    barTabs.push(moreTabs.splice(promotable, 1)[0])
  }

  return { barTabs, moreTabs }
}

/** Spoken text for a tab's badge; the only badge is Bidding's count of the user's outbid bids. */
export function outbidBadgeLabel(count: number): string {
  return `${count} outbid ${count === 1 ? 'bid' : 'bids'}`
}
