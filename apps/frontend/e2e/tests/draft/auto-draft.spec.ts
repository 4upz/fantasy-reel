import { test, expect, openDraft, startDraft, searchDraft, pickMovie } from '../../fixtures/draft.fixture'
import { scanA11y } from '../../helpers/a11y.helper'
import { getAdminClient } from '../../helpers/supabase.helper'
import { seedDraftMovieCache } from '../../helpers/draft-cache.helper'
import { daysFromNow } from '../../fixtures/test-data'

// Two rounds leave the first player's second turn after the bot's.
test.use({ draftSlots: 2 })

test('a commissioner turns auto-draft on for a player, whose ranked wishlist is then drafted', async ({
  leagueOwnerPage: owner, authedPage: member, readyDraft,
}, testInfo) => {
  // Edge Functions hold a feature flag for up to 60 seconds.
  test.setTimeout(180_000)
  const admin = getAdminClient()
  const memberTeamId = readyDraft.teamIds[1]
  const [taken, first, second, third] = readyDraft.movies
  const late = { ...third, tmdb_id: third.tmdb_id + 100, title: `${readyDraft.query} Late`, release_date: daysFromNow(400) }
  const wishlist = [first, second, third, late]
  let cacheKeys: string[] = []
  const { data: flagBefore } = await admin.from('feature_flags').select('enabled, config').eq('key', 'auto_draft').single()
  const { data: team } = await admin.from('teams')
    .select('league_participants(user_id, profiles(display_name))').eq('id', memberTeamId).single()
  const seat = team!.league_participants as unknown as { user_id: string; profiles: { display_name: string } }

  try {
    const { data: league } = await admin.from('leagues').update({ season_end: daysFromNow(200) })
      .eq('id', readyDraft.id).select('series_id').single()
    await admin.from('wishlisted_movies').insert(wishlist
      .map(movie => ({ user_id: seat.user_id, tmdb_id: movie.tmdb_id, title: movie.title })))
    cacheKeys = await seedDraftMovieCache([late])
    // Only this league, so tests running beside this one see no change.
    await admin.from('feature_flags').update({ enabled: true, config: { series_ids: [league!.series_id] } }).eq('key', 'auto_draft')

    await expect(async () => {
      await openDraft(owner, readyDraft)
      await expect(owner.getByTestId('auto-draft-card')).toBeVisible({ timeout: 4_000 })
    }).toPass({ timeout: 75_000 })
    const memberSwitch = owner.getByRole('switch', { name: `Auto-draft for ${seat.profiles.display_name}` })
    await memberSwitch.click()
    await expect(memberSwitch).toBeChecked()
    await scanA11y(owner, testInfo, 'draft page with auto-draft switches')

    // The player is told, and ranks their wishlist from there.
    await openDraft(member, readyDraft)
    await expect(member.getByTestId('auto-draft-banner')).toBeVisible()
    await member.getByRole('link', { name: 'Edit ranking' }).click()
    const ranking = member.getByTestId('draft-ranking')
    // It opens too late for this season, so auto-draft would pass it over.
    await expect(ranking.getByRole('listitem').filter({ hasText: late.title })).toContainText('season, so auto-draft skips it')
    await expect(ranking.getByText('so auto-draft skips it')).toHaveCount(1)
    for (const movie of [second, third, first]) {
      await ranking.getByRole('button', { name: `Rank ${movie.title}`, exact: true }).click()
    }
    const saved = member.waitForResponse(response => response.url().includes('/rpc/set_wishlist_ranking'))
    await ranking.getByRole('combobox', { name: `Position of ${first.title}` }).selectOption('1')
    await saved
    await expect(ranking.getByRole('listitem').first()).toContainText(first.title)
    await scanA11y(member, testInfo, 'draft ranking')

    await openDraft(member, readyDraft)
    await expect(member.getByTestId('auto-draft-next').getByRole('listitem').first()).toContainText(`${first.title}No. 1 on your wishlist`)

    // Their turn comes, and the bot takes it.
    await startDraft(owner, readyDraft)
    await searchDraft(owner, readyDraft)
    await pickMovie(owner, taken)
    // The local Edge runtime ends background work with the request, so the bot's
    // own start after a pick is lost here; the cron that backs it up is not.
    const { error: runError } = await admin.functions.invoke('process-auto-drafts')
    expect(runError).toBeNull()
    await expect(owner.getByTestId('draft-progress')).toContainText('2/6', { timeout: 30_000 })
    const { data: pick } = await admin.from('draft_picks').select('auto_drafted, movies(tmdb_id)')
      .eq('league_id', readyDraft.id).eq('team_id', memberTeamId).single()
    expect(pick).toMatchObject({ auto_drafted: true, movies: { tmdb_id: first.tmdb_id } })
    await expect(owner.getByTestId('draft-history')).toContainText('Auto-drafted')

    await member.getByRole('button', { name: 'Pick for myself' }).click()
    await expect(member.getByTestId('auto-draft-banner')).toHaveCount(0)
    await expect(member.getByRole('switch', { name: 'Auto-draft my picks' })).not.toBeChecked()
  } finally {
    if (flagBefore) await admin.from('feature_flags').update(flagBefore).eq('key', 'auto_draft')
    await admin.from('wishlisted_movies').delete().eq('user_id', seat.user_id).in('tmdb_id', wishlist.map(movie => movie.tmdb_id))
    await admin.from('tmdb_cache').delete().in('cache_key', cacheKeys)
  }
})
