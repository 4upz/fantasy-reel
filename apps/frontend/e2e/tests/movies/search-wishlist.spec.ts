import { test, expect } from '../../fixtures/auth.fixture'
import { setupAllMocks, MOCK_MOVIES } from '../../helpers/mock-api.helper'
import { getAdminClient } from '../../helpers/supabase.helper'

test.describe('Wishlist from movie search', () => {
  test('a search result and its details can both change the wishlist', async ({
    authedPage: page,
    testUser,
  }) => {
    const movie = MOCK_MOVIES[0]
    const savedIds = async () => {
      const { data } = await getAdminClient()
        .from('wishlisted_movies')
        .select('tmdb_id')
        .eq('user_id', testUser.id)
      return data?.map(row => row.tmdb_id)
    }

    await setupAllMocks(page)
    await page.goto('/movies')
    // The floating copy of the search box comes first in the DOM, inert until scrolled.
    await page.getByRole('searchbox', { name: 'Search movies' }).last().fill(movie.title)

    // Adding from the result saves it without opening the movie.
    const heart = page.getByRole('button', { name: `Wishlist ${movie.title}` })
    await expect(heart).toHaveAttribute('aria-pressed', 'false')
    await heart.click()
    await expect(heart).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect.poll(savedIds).toEqual([movie.tmdb_id])

    // The details show the same state, and can remove it again.
    await page.getByRole('list').getByRole('button', { name: new RegExp(`^${movie.title}`) }).click()
    const dialogHeart = page.getByRole('dialog').getByRole('button', { name: `Wishlist ${movie.title}` })
    await expect(dialogHeart).toHaveAttribute('aria-pressed', 'true')
    await dialogHeart.click()
    await expect(dialogHeart).toHaveAttribute('aria-pressed', 'false')
    await expect.poll(savedIds).toEqual([])
  })
})
