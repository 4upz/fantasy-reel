import { test, expect } from '../../fixtures/auth.fixture'
import { getAdminClient } from '../../helpers/supabase.helper'

test.describe('Notification bell', () => {
  test('clicking a notification marks it read, even while the list is still refreshing', async ({
    authedPage: page,
    testUser,
  }) => {
    const admin = getAdminClient()
    const { data: rows, error } = await admin
      .from('notifications')
      .insert([
        { user_id: testUser.id, type: 'movie_scored', title: 'First score', body: 'Your movie scored.' },
        { user_id: testUser.id, type: 'movie_scored', title: 'Second score', body: 'Your movie scored.' },
      ])
      .select('id, title')
    expect(error).toBeNull()
    const clicked = rows!.find(row => row.title === 'First score')!

    await page.goto('/wishlist')
    await expect(page.getByRole('button', { name: 'Notifications (2 unread)' })).toBeVisible()

    // Opening the bell refetches. Hold that response, which was read before
    // the click and still says unread, until the click has been saved.
    let releaseList = () => {}
    const saved = new Promise<void>(resolve => { releaseList = resolve })
    await page.route(/\/rest\/v1\/notifications\?/, async route => {
      if (route.request().method() !== 'GET') return route.continue()
      const response = await route.fetch()
      await saved
      await route.fulfill({ response })
    })
    const staleList = page.waitForResponse(
      response => response.url().includes('/rest/v1/notifications?') && response.request().method() === 'GET'
    )

    await page.getByRole('button', { name: 'Notifications (2 unread)' }).click()
    await page.getByRole('link', { name: /First score/ }).click()

    const oneUnread = page.getByRole('button', { name: 'Notifications (1 unread)' })
    await expect(oneUnread).toBeVisible()
    await expect.poll(async () => {
      const { data } = await admin.from('notifications').select('read_at').eq('id', clicked.id).single()
      return data?.read_at ?? null
    }).not.toBeNull()

    releaseList()
    await (await staleList).finished()
    await page.waitForURL('**/dashboard')
    await oneUnread.click()
    await expect(page.getByRole('link', { name: /Unread: Second score/ })).toBeVisible()
    await expect(page.getByRole('link', { name: /Unread: First score/ })).toHaveCount(0)
  })
})
