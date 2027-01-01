import type { Page, TestInfo } from '@playwright/test'
import { test, expect } from '../../fixtures/league.fixture'
import { setupAllMocks } from '../../helpers/mock-api.helper'
import { scanA11y } from '../../helpers/a11y.helper'
import { getAdminClient } from '../../helpers/supabase.helper'

/**
 * The season-tab tours: Overview, Standings, Roster, Bidding, Trading, and the
 * results tour once a season ends. bidding-tour.spec.ts covers what the engine
 * does with an outcome (snooze, hide, replay); this walks the content.
 *
 * Tours are opted into with `window.__FANTASY_REEL_TOURS__`. Every test has its
 * own user and browser context, and expects at most one automatic tour: a user
 * who has just finished one may not get the next straight away.
 *
 * Key UI elements:
 * - tour-card (data-tour-id names the tour), tour-next, tour-replay
 * - .tour-spotlight: the ring around a step's element, absent when the step
 *   has none
 */

declare global {
  interface Window {
    __FANTASY_REEL_TOURS__?: boolean
  }
}

interface Step {
  title: string
  /** Points at an element on the page. Default true. */
  anchored?: boolean
}

async function openWithTours(page: Page, path: string): Promise<void> {
  await setupAllMocks(page)
  await page.addInitScript(() => {
    window.__FANTASY_REEL_TOURS__ = true
  })
  await page.goto(path)
}

/** Wait for the tour, then press through it: these steps, in this order, and no others. */
async function walkTour(page: Page, testInfo: TestInfo, id: string, steps: Step[]): Promise<void> {
  const card = page.getByTestId('tour-card')
  await expect(card).toBeVisible({ timeout: 15000 })
  await expect(card).toHaveAttribute('data-tour-id', id)

  for (const [index, { title, anchored = true }] of steps.entries()) {
    await expect(page.getByRole('dialog', { name: title, exact: true })).toBeVisible()
    await expect(page.locator('.tour-spotlight'), `"${title}" highlights its element`).toHaveCount(anchored ? 1 : 0)
    await scanA11y(page, testInfo, `${id} tour, "${title}"`, { include: '[data-testid="tour-card"]' })

    const next = page.getByTestId('tour-next')
    await expect(next).toHaveText(index === steps.length - 1 ? 'Finish' : 'Next')
    await next.click()
  }
  await expect(card).toHaveCount(0)
}

const OVERVIEW_STEPS: Step[] = [
  { title: 'Critics decide your score', anchored: false },
  { title: 'Points count from release day' },
  { title: 'Improve your team between releases' },
]

test.describe('Season tours @tours', () => {
  test('Overview starts its tour in a first season', async ({ authedPage, activeLeague }, testInfo) => {
    await openWithTours(authedPage, `/league/${activeLeague.id}/dashboard`)
    await walkTour(authedPage, testInfo, 'league-overview', OVERVIEW_STEPS)
  })

  // The last step points at the bottom bar here, and at the tabs on desktop.
  test('Overview tour on a phone', async ({ authedPage, activeLeague }, testInfo) => {
    await authedPage.setViewportSize({ width: 390, height: 844 })
    await openWithTours(authedPage, `/league/${activeLeague.id}/dashboard`)
    await walkTour(authedPage, testInfo, 'league-overview', OVERVIEW_STEPS)
  })

  test('Roster starts its tour in a first season', async ({ authedPage, rosterLeague }, testInfo) => {
    await openWithTours(authedPage, `/league/${rosterLeague.id}/roster`)
    await walkTour(authedPage, testInfo, 'roster', [
      { title: 'Drops are limited' },
      { title: 'Drop before it opens' },
      { title: 'Your counterpicks' },
    ])
  })

  test('Bidding starts its tour in a first season', async ({ authedPage, biddingLeague }, testInfo) => {
    // The fixture has no bid cutoff and no counterpick bids, which drops a step each.
    const { error } = await getAdminClient()
      .from('leagues')
      .update({ new_bid_cutoff_hours: 48, bidding_counterpick_slots: 1 })
      .eq('id', biddingLeague.id)
    expect(error).toBeNull()

    await openWithTours(authedPage, `/league/${biddingLeague.id}/bidding`)
    await walkTour(authedPage, testInfo, 'bidding', [
      { title: 'Pick up movies the draft missed' },
      { title: 'Get new bids in during open bidding' },
      { title: 'Bid, even with a full roster' },
      { title: 'Bet against a rival’s movie' },
    ])
  })

  test('Trading starts its tour in a first season', async ({ authedPage, tradingLeagueWithTrade }, testInfo) => {
    await openWithTours(authedPage, `/league/${tradingLeagueWithTrade.id}/trading`)
    await walkTour(authedPage, testInfo, 'trading', [
      { title: 'Make an offer' },
      { title: 'When an offer comes in' },
      { title: 'When a trade goes through', anchored: false },
    ])
  })

  test('Standings plays its tour only when asked', async ({ authedPage, scoredLeague }, testInfo) => {
    await openWithTours(authedPage, `/league/${scoredLeague.id}/standings`)
    await expect(authedPage.getByTestId('standings-container')).toBeVisible({ timeout: 10000 })
    await authedPage.waitForTimeout(3000)
    await expect(authedPage.getByTestId('tour-card')).toHaveCount(0)

    await authedPage.getByTestId('tour-replay').click()
    await walkTour(authedPage, testInfo, 'standings', [
      { title: 'Pending movies can still move' },
      { title: 'Scout the other teams' },
    ])
  })

  test('a finished season shows the commissioner its results tour', async ({ leagueOwnerPage, activeLeague }, testInfo) => {
    const { data, error } = await getAdminClient()
      .rpc('complete_league_season', { p_league_id: activeLeague.id, p_trigger: 'owner' })
    expect(error).toBeNull()
    expect(data).toMatchObject({ ok: true })

    await openWithTours(leagueOwnerPage, `/league/${activeLeague.id}/dashboard`)
    await walkTour(leagueOwnerPage, testInfo, 'season-results', [
      { title: 'See how the season finished' },
      { title: 'Start the next season' },
    ])
  })
})
