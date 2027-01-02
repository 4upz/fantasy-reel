import { test, expect } from '../../fixtures/league.fixture'
import { createPickupBid, getAdminClient } from '../../helpers/supabase.helper'
import { daysFromNow } from '../../fixtures/test-data'
import { waitForPageSettle } from '../../helpers/ui.helper'

/**
 * League Tabs Navigation E2E Tests
 *
 * Tests the horizontal tab navigation (LeagueTabs) inside the league layout, plus
 * the bottom bar (LeagueBottomNav) that replaces it below `lg`.
 * Tabs: Overview, Standings, Draft, Bidding, Trading, Roster, Settings (owner only)
 *
 * Draft is demoted once a league reaches active/completed: still reachable, but it
 * sorts to the end of the desktop strip (ahead of Settings) and drops off the
 * mobile bottom bar into the "More" sheet. See leagueNav.ts.
 *
 * Fixtures used:
 * - activeLeague: active-status league with testUser as non-owner participant
 * - draftReadyLeague: setup-status league with testUser as participant
 * - authedPage: page authenticated as testUser (non-owner)
 */

test.describe('League Tabs Navigation', () => {
  test.describe('P0 - Critical', () => {
    test('tabs render on league page @critical', async ({ authedPage, activeLeague }) => {
      await authedPage.goto(`/league/${activeLeague.id}/dashboard`)
      await waitForPageSettle(authedPage)

      // Verify tab navigation container exists
      const tabNav = authedPage.locator('[data-testid="league-tabs"]')
      await expect(tabNav).toBeVisible({ timeout: 10000 })

      // Verify core tab names are visible
      await expect(tabNav.getByText('Overview')).toBeVisible()
      await expect(tabNav.getByText('Standings')).toBeVisible()
      await expect(tabNav.getByText('Draft')).toBeVisible()
      await expect(tabNav.getByText('Roster')).toBeVisible()
    })

    test('clicking a tab navigates to correct page @critical', async ({
      authedPage,
      activeLeague,
    }) => {
      await authedPage.goto(`/league/${activeLeague.id}/dashboard`)
      await waitForPageSettle(authedPage)

      const tabNav = authedPage.locator('[data-testid="league-tabs"]')
      await expect(tabNav).toBeVisible({ timeout: 10000 })

      // Click Draft tab and verify URL
      await tabNav.getByRole('link', { name: 'Draft' }).click()
      await authedPage.waitForURL(`**/league/${activeLeague.id}/draft`)
      expect(authedPage.url()).toContain(`/league/${activeLeague.id}/draft`)

      // Click Roster tab and verify URL
      await tabNav.getByRole('link', { name: 'Roster' }).click()
      await authedPage.waitForURL(`**/league/${activeLeague.id}/roster`)
      expect(authedPage.url()).toContain(`/league/${activeLeague.id}/roster`)
    })

    test('active tab is highlighted with aria-current @critical', async ({
      authedPage,
      activeLeague,
    }) => {
      // On dashboard, Overview tab should be active
      await authedPage.goto(`/league/${activeLeague.id}/dashboard`)
      await waitForPageSettle(authedPage)

      const tabNav = authedPage.locator('[data-testid="league-tabs"]')
      await expect(tabNav).toBeVisible({ timeout: 10000 })

      const overviewTab = tabNav.getByRole('link', { name: 'Overview' })
      await expect(overviewTab).toHaveAttribute('aria-current', 'page')

      // Navigate to Draft, verify Draft tab is active and Overview is not
      await tabNav.getByRole('link', { name: 'Draft' }).click()
      await authedPage.waitForURL(`**/league/${activeLeague.id}/draft`)

      const draftTab = tabNav.getByRole('link', { name: 'Draft' })
      await expect(draftTab).toHaveAttribute('aria-current', 'page')
      await expect(overviewTab).not.toHaveAttribute('aria-current', 'page')
    })

    test('active underline slides to the newly selected tab @critical', async ({
      authedPage,
      activeLeague,
    }) => {
      await authedPage.goto(`/league/${activeLeague.id}/dashboard`)
      await waitForPageSettle(authedPage)

      const tabNav = authedPage.locator('[data-testid="league-tabs"]')
      await expect(tabNav).toBeVisible({ timeout: 10000 })

      const indicator = tabNav.locator('[data-testid="league-tab-indicator"]')
      const overviewTab = tabNav.getByRole('link', { name: 'Overview' })
      await expect(indicator).toBeVisible()

      await expect
        .poll(async () => {
          const [indicatorBox, overviewBox] = await Promise.all([
            indicator.boundingBox(),
            overviewTab.boundingBox(),
          ])

          if (!indicatorBox || !overviewBox) return Number.POSITIVE_INFINITY
          return Math.max(
            Math.abs(indicatorBox.x - overviewBox.x),
            Math.abs(indicatorBox.width - overviewBox.width),
          )
        })
        .toBeLessThan(1)

      await indicator.evaluate((element) => {
        const handleTransitionStart = (event: Event) => {
          if ((event as TransitionEvent).propertyName !== 'transform') return
          element.setAttribute('data-transform-transition-started', 'true')
          element.removeEventListener('transitionstart', handleTransitionStart)
        }

        element.setAttribute('data-transform-transition-started', 'false')
        element.addEventListener('transitionstart', handleTransitionStart)
      })

      const rosterTab = tabNav.getByRole('link', { name: 'Roster' })
      await rosterTab.click()
      await authedPage.waitForURL(`**/league/${activeLeague.id}/roster`)

      await expect(indicator).toHaveAttribute('data-transform-transition-started', 'true')
      await expect
        .poll(async () => {
          const [indicatorBox, rosterBox] = await Promise.all([
            indicator.boundingBox(),
            rosterTab.boundingBox(),
          ])

          if (!indicatorBox || !rosterBox) return Number.POSITIVE_INFINITY
          return Math.max(
            Math.abs(indicatorBox.x - rosterBox.x),
            Math.abs(indicatorBox.width - rosterBox.width),
          )
        })
        .toBeLessThan(1)
    })
  })

  test.describe('P1 - Important', () => {
    test('hides post-draft tabs for pre-active leagues', async ({
      authedPage,
      draftReadyLeague,
    }) => {
      await authedPage.goto(`/league/${draftReadyLeague.id}/draft`)
      await waitForPageSettle(authedPage)

      const tabNav = authedPage.locator('[data-testid="league-tabs"]')
      await expect(tabNav).toBeVisible({ timeout: 10000 })

      // Standings, Bidding, and Trading should NOT be visible (hidden entirely)
      await expect(tabNav.getByText('Standings')).not.toBeVisible()
      await expect(tabNav.getByText('Bidding')).not.toBeVisible()
      await expect(tabNav.getByText('Trading')).not.toBeVisible()

      // Overview, Draft, and Roster should be visible as links
      await expect(tabNav.getByRole('link', { name: 'Overview' })).toBeVisible()
      await expect(tabNav.getByRole('link', { name: 'Draft' })).toBeVisible()
      await expect(tabNav.getByRole('link', { name: 'Roster' })).toBeVisible()

      // Verify tab count: Overview, Draft, Roster = 3 links (testUser is not owner, so no Settings)
      await expect(tabNav.getByRole('link')).toHaveCount(3)
    })

    test('draft is demoted to the end of the strip for active leagues', async ({
      authedPage,
      activeLeague,
    }) => {
      await authedPage.goto(`/league/${activeLeague.id}/dashboard`)
      await waitForPageSettle(authedPage)

      const tabNav = authedPage.locator('[data-testid="league-tabs"]')
      await expect(tabNav).toBeVisible({ timeout: 10000 })

      const demoted = tabNav.locator('[data-testid="league-tab-secondary"]')
      await expect(demoted).toHaveCount(1)
      await expect(demoted).toHaveText('Draft')

      // Sorts to the end of the run instead of keeping its canonical third slot.
      // testUser is not the owner here, so Draft is last; for owners it lands
      // immediately before Settings.
      await expect(tabNav.getByRole('link').last()).toHaveAttribute(
        'href',
        `/league/${activeLeague.id}/draft`,
      )
    })

    test('draft stays a primary tab before the season starts', async ({
      authedPage,
      draftReadyLeague,
    }) => {
      await authedPage.goto(`/league/${draftReadyLeague.id}/draft`)
      await waitForPageSettle(authedPage)

      const tabNav = authedPage.locator('[data-testid="league-tabs"]')
      await expect(tabNav).toBeVisible({ timeout: 10000 })

      await expect(tabNav.locator('[data-testid="league-tab-secondary"]')).toHaveCount(0)
      await expect(tabNav.getByRole('link', { name: 'Draft' })).toHaveAttribute('aria-current', 'page')
    })

    test('settings tab not visible for non-owner', async ({
      authedPage,
      activeLeague,
    }) => {
      // authedPage is logged in as testUser, who is NOT the league owner
      await authedPage.goto(`/league/${activeLeague.id}/dashboard`)
      await waitForPageSettle(authedPage)

      const tabNav = authedPage.locator('[data-testid="league-tabs"]')
      await expect(tabNav).toBeVisible({ timeout: 10000 })

      // Settings tab should NOT be visible for non-owner
      await expect(tabNav.getByText('Settings')).not.toBeVisible()
    })

    // Skip: No ownerPage fixture available to test owner seeing Settings tab
    test.skip('settings tab visible for owner', async () => {
      // Would need a page authenticated as leagueOwner to verify
      // Settings tab is visible. Current fixtures only provide
      // authedPage (testUser) and secondUserPage (secondUser).
    })

    test('tab navigation preserves league context', async ({
      authedPage,
      activeLeague,
    }) => {
      await authedPage.goto(`/league/${activeLeague.id}/dashboard`)
      await waitForPageSettle(authedPage)

      const tabNav = authedPage.locator('[data-testid="league-tabs"]')
      await expect(tabNav).toBeVisible({ timeout: 10000 })

      // Click through multiple tabs and verify league ID stays the same
      await tabNav.getByRole('link', { name: 'Draft' }).click()
      await authedPage.waitForURL(`**/league/${activeLeague.id}/draft`)
      expect(authedPage.url()).toContain(`/league/${activeLeague.id}`)

      await tabNav.getByRole('link', { name: 'Roster' }).click()
      await authedPage.waitForURL(`**/league/${activeLeague.id}/roster`)
      expect(authedPage.url()).toContain(`/league/${activeLeague.id}`)

      await tabNav.getByRole('link', { name: 'Overview' }).click()
      await authedPage.waitForURL(`**/league/${activeLeague.id}/dashboard`)
      expect(authedPage.url()).toContain(`/league/${activeLeague.id}`)
    })
  })

  test.describe('P2 - Nice to have', () => {
    test('all tabs render for active league', async ({
      authedPage,
      activeLeague,
    }) => {
      await authedPage.goto(`/league/${activeLeague.id}/dashboard`)
      await waitForPageSettle(authedPage)

      const tabNav = authedPage.locator('[data-testid="league-tabs"]')
      await expect(tabNav).toBeVisible({ timeout: 10000 })

      // All 6 non-owner tabs should be visible as clickable links
      const expectedTabs = ['Overview', 'Standings', 'Draft', 'Bidding', 'Trading', 'Roster']
      for (const tabName of expectedTabs) {
        await expect(tabNav.getByRole('link', { name: tabName })).toBeVisible()
      }

      // Verify tab count: 6 links for non-owner
      await expect(tabNav.getByRole('link')).toHaveCount(6)
    })
  })
})

test.describe('League Bottom Nav (mobile)', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('active league puts Roster on the bar and Draft in the More sheet', async ({
    authedPage,
    activeLeague,
  }) => {
    await authedPage.goto(`/league/${activeLeague.id}/dashboard`)
    await waitForPageSettle(authedPage)

    const bottomNav = authedPage.locator('[data-testid="league-bottom-nav"]')
    await expect(bottomNav).toBeVisible({ timeout: 10000 })

    // Roster takes the slot Draft used to hold during the season
    await expect(bottomNav.getByRole('link', { name: 'Roster' })).toBeVisible()
    await expect(bottomNav.getByRole('link', { name: 'Draft' })).toHaveCount(0)

    // Draft is one tap away rather than gone
    await bottomNav.getByRole('button', { name: 'More' }).click()

    const sheet = authedPage.getByRole('dialog', { name: 'More league pages' })
    await expect(sheet).toBeVisible()

    const draftLink = sheet.getByRole('link', { name: 'Draft' })
    await expect(draftLink).toBeVisible()
    await draftLink.click()
    await authedPage.waitForURL(`**/league/${activeLeague.id}/draft`)
  })

  test('pre-active league keeps Draft on the bar', async ({
    authedPage,
    draftReadyLeague,
  }) => {
    await authedPage.goto(`/league/${draftReadyLeague.id}/dashboard`)
    await waitForPageSettle(authedPage)

    const bottomNav = authedPage.locator('[data-testid="league-bottom-nav"]')
    await expect(bottomNav).toBeVisible({ timeout: 10000 })

    await expect(bottomNav.getByRole('link', { name: 'Draft' })).toBeVisible()
  })
})

test.describe('League tabs follow bidding and trading', () => {
  test('the Bidding tab counts outbid bids and updates live', async ({ authedPage, biddingLeague }) => {
    const bid = await createPickupBid(biddingLeague.id, biddingLeague.teamId, 990021, 5, { title: 'Outbid Movie' }, { status: 'outbid' })
    await authedPage.goto(`/league/${biddingLeague.id}/standings`)
    const bidding = authedPage.getByTestId('league-tabs').getByRole('link', { name: /Bidding/ })
    await expect(bidding).toContainText('1 outbid bid')

    await expect(async () => {
      // Repeat the write until the page's Realtime subscription is listening.
      await getAdminClient().from('pickup_bids').update({ status: 'outbid' }).eq('id', bid.id).throwOnError()
      await getAdminClient().from('pickup_bids').update({ status: 'active' }).eq('id', bid.id).throwOnError()
      await expect(bidding).not.toContainText('outbid', { timeout: 2000 })
    }).toPass({ timeout: 20000 })
  })

  test('the Trading tab is hidden while trading is off', async ({ authedPage, biddingLeague }) => {
    await getAdminClient().from('leagues').update({ trades_enabled: false }).eq('id', biddingLeague.id).throwOnError()
    await authedPage.goto(`/league/${biddingLeague.id}/standings`)
    const tabs = authedPage.getByTestId('league-tabs')
    await expect(tabs.getByRole('link', { name: /Bidding/ })).toBeVisible()
    await expect(tabs.getByRole('link', { name: 'Trading' })).toHaveCount(0)
  })

  test('trades cannot be proposed after the deadline', async ({ authedPage, biddingLeague }) => {
    await getAdminClient().from('leagues')
      .update({ trades_enabled: true, trade_deadline: daysFromNow(-1) }).eq('id', biddingLeague.id).throwOnError()
    await authedPage.goto(`/league/${biddingLeague.id}/trading`)
    await expect(authedPage.getByTestId('trading-closed')).toContainText('Trading closed at the deadline')
    await expect(authedPage.getByTestId('propose-trade-button')).toHaveCount(0)
  })

  test('bid history says why a bid did not win', async ({ authedPage, biddingLeague }) => {
    const bids = [
      { title: 'No Room Movie', tmdbId: 990022, status: 'lost', reason: 'no_slots' },
      { title: 'Released Movie', tmdbId: 990023, status: 'cancelled', reason: 'movie_released' },
      { title: 'Withdrawn Movie', tmdbId: 990024, status: 'cancelled', reason: 'user_cancelled' },
    ] as const
    for (const { title, tmdbId, status, reason } of bids) {
      const bid = await createPickupBid(biddingLeague.id, biddingLeague.teamId, tmdbId, 5, { title }, { status })
      await getAdminClient().from('pickup_bids').update({ resolution_reason: reason }).eq('id', bid.id).throwOnError()
    }
    await authedPage.goto(`/league/${biddingLeague.id}/bidding/history`)
    const history = authedPage.getByTestId('bid-history-panel')
    await expect(history.getByRole('article', { name: /No Room Movie/ })).toContainText('No roster room')
    await expect(history.getByRole('article', { name: /Released Movie/ })).toContainText('Cancelled: The movie released before processing')
    await expect(history.getByText('Withdrawn Movie')).toHaveCount(0)
  })
})
