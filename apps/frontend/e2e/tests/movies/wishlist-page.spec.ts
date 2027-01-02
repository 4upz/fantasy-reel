import { test, expect } from '../../fixtures/league.fixture'
import { setupAllMocks, MOCK_MOVIES } from '../../helpers/mock-api.helper'
import { getAdminClient } from '../../helpers/supabase.helper'

const [first, second] = MOCK_MOVIES

async function seedWishlist(userId: string, movies: Array<(typeof MOCK_MOVIES)[number]>) {
  const { error } = await getAdminClient()
    .from('wishlisted_movies')
    .insert(movies.map(({ tmdb_id, title }) => ({ user_id: userId, tmdb_id, title })))
  if (error) throw error
}

async function savedIds(userId: string): Promise<number[] | undefined> {
  const { data } = await getAdminClient()
    .from('wishlisted_movies')
    .select('tmdb_id')
    .eq('user_id', userId)
  return data?.map((row) => row.tmdb_id)
}

test.describe('Wishlist page', () => {
  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

    test('a card opens its details, and shows its remove button without hovering', async ({
      authedPage: page,
      testUser,
    }) => {
      await seedWishlist(testUser.id, [first, second])
      await setupAllMocks(page)
      await page.goto('/wishlist')

      await page.getByRole('button', { name: first.title, exact: true }).tap()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('button', { name: `Wishlist ${first.title}` }))
        .toHaveAttribute('aria-pressed', 'true')
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)

      // toBeVisible ignores opacity, which is how the button used to hide.
      const remove = page.getByRole('button', { name: `Remove ${first.title} from wishlist` })
      await expect(remove).toHaveCSS('opacity', '1')
      await remove.tap()
      await expect(remove).toHaveCount(0)
      await expect(page.getByRole('button', { name: second.title, exact: true })).toBeVisible()
      await expect.poll(() => savedIds(testUser.id)).toEqual([second.tmdb_id])
    })
  })

  test('removing a movie from its details also removes its card', async ({ authedPage: page, testUser }) => {
    await seedWishlist(testUser.id, [first, second])
    await setupAllMocks(page)
    await page.goto('/wishlist')

    await page.getByRole('button', { name: first.title, exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: `Wishlist ${first.title}` }).click()
    await page.keyboard.press('Escape')

    await expect(page.getByRole('button', { name: first.title, exact: true })).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: /Wishlist/ })).toBeFocused()
    await expect.poll(() => savedIds(testUser.id)).toEqual([second.tmdb_id])
  })

  test("the league overview links to players' shared lists, which can be added from", async ({
    authedPage: page,
    testUser,
    leagueOwner,
    activeLeague,
  }) => {
    await seedWishlist(leagueOwner.id, [first])
    await getAdminClient().from('profiles').update({ wishlist_public: true }).eq('user_id', leagueOwner.id)
    await setupAllMocks(page)

    await page.goto(`/league/${activeLeague.id}/dashboard`)
    await page.getByRole('link', { name: 'View shared wishlists' }).click()
    await page.waitForURL(`/wishlist?view=league&league=${activeLeague.id}`, { timeout: 30_000 })

    await expect(page.getByRole('button', { name: 'League wishlists' })).toHaveAttribute('aria-pressed', 'true')
    await page.getByRole('button', { name: /1 movie/ }).click()
    const heart = page.getByRole('button', { name: `Wishlist ${first.title}` })
    await heart.click()
    await expect(heart).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => savedIds(testUser.id)).toEqual([first.tmdb_id])
  })

  test('the header controls stay clear of the profile menu', async ({ authedPage: page, activeLeague }) => {
    for (const width of [1024, 1280, 1440, 1760]) {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/wishlist')
      await expect(page.getByRole('combobox').first()).toContainText(activeLeague.name)
      const settings = await page.getByRole('button', { name: 'Wishlist settings' }).boundingBox()
      const menu = await page.locator('.profile-cluster').boundingBox()
      const clear = settings!.x + settings!.width <= menu!.x || settings!.y >= menu!.y + menu!.height
      expect(clear, `settings button at ${width}px`).toBe(true)
    }
  })
})
