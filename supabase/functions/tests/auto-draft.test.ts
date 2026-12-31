/** Auto-draft end to end: who may switch it, what stays private, and the bot making a pick. */
import { assert, assertEquals, assertExists } from '@std/assert'
import { createTestFactory, getAnonClient, getServiceClient, getUserId, invokeFunction, uniqueName, waitFor } from './_setup.ts'

Deno.test({
  name: 'auto-draft',
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async (t) => {
    const { client, secondClient, factory } = await createTestFactory()
    const service = getServiceClient()
    const { data: flagBefore } = await service.from('feature_flags').select('enabled, config').eq('key', 'auto_draft').single()
    const memberId = await getUserId(secondClient)
    const baseId = 1_970_000_000 + Math.floor(Math.random() * 1_000_000)
    const movies = [baseId, baseId + 1, baseId + 2, baseId + 3]
    const late = baseId + 4
    // Ranked in this order, and enough of them that no pick needs TMDb's list.
    const ranking = [baseId + 2, baseId, baseId + 3]
    const releaseDate = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10)

    try {
      const leagueId = await factory.createDraftingLeague(uniqueName('auto-draft'))
      // The default season can end before the test movies open.
      const seasonEnd = new Date(Date.now() + 200 * 86400_000).toISOString().slice(0, 10)
      const { data: league, error: leagueError } = await service.from('leagues')
        .update({ season_end: seasonEnd }).eq('id', leagueId).select('series_id').single()
      assertEquals(leagueError, null)
      const { data: participants } = await service.from('league_participants').select('user_id, teams(id)').eq('league_id', leagueId)
      const teamOf = (own: boolean) => (participants!.find((p) => (p.user_id === memberId) === own)!.teams as unknown as { id: string }).id
      const memberTeam = teamOf(true)
      const ownerTeam = teamOf(false)
      for (const tmdbId of movies) await factory.cacheDraftMovie(tmdbId, { release_date: releaseDate, title: `Auto ${tmdbId - baseId}` })
      await factory.cacheDraftMovie(late, { release_date: new Date(Date.now() + 400 * 86400_000).toISOString().slice(0, 10), title: 'Auto late' })
      const { error: wishlistError } = await service.from('wishlisted_movies')
        .insert([...movies, late].map((tmdb_id) => ({ user_id: memberId, tmdb_id, title: `Auto ${tmdb_id - baseId}` })))
      assertEquals(wishlistError, null)

      await t.step('is unavailable while the switch is off for this league', async () => {
        const { data } = await invokeFunction<{ available: boolean }>(client, 'get-auto-draft', { league_id: leagueId })
        assertEquals(data, { available: false })
      })

      await service.from('feature_flags').update({ enabled: true, config: { series_ids: [league!.series_id] } }).eq('key', 'auto_draft')

      await t.step('becomes available to this league (after the 60s flag cache turns over)', async () => {
        await waitFor(async () => {
          const { data } = await invokeFunction<{ available: boolean }>(client, 'get-auto-draft', {})
          return data?.available === true
        }, 70_000, 2_000)
      })

      await t.step('needs a sign-in and a seat in the league', async () => {
        assertEquals((await invokeFunction(getAnonClient(), 'get-auto-draft', { league_id: leagueId })).error, 'Unauthorized')
        assertEquals((await invokeFunction(getAnonClient(), 'set-auto-draft', { league_id: leagueId, team_id: memberTeam, enabled: true })).error, 'Unauthorized')
        assertEquals((await invokeFunction(client, 'get-auto-draft', { league_id: crypto.randomUUID() })).error, 'You are not a member of this league')
      })

      await t.step('a member can save a private ranking', async () => {
        assertEquals((await secondClient.rpc('set_wishlist_ranking', { p_tmdb_ids: ranking })).error, null)
        const { data: own } = await secondClient.from('wishlist_ranks').select('tmdb_id').order('position')
        assertEquals(own?.map((row) => row.tmdb_id), ranking)
        const { data: seenByOwner } = await client.from('wishlist_ranks').select('tmdb_id').eq('user_id', memberId)
        assertEquals(seenByOwner, [])
      })

      await t.step('the ranking marks movies that open after the season', async () => {
        const { data } = await invokeFunction<{ season_year: number; after_season: number[] }>(secondClient, 'get-auto-draft', { ranking: true })
        assertExists(data?.season_year)
        assertEquals(data?.after_season.filter((id) => movies.includes(id) || id === late), [late])
      })

      await t.step("a member cannot switch someone else's, and the commissioner cannot choose how others pick", async () => {
        assertExists((await invokeFunction(secondClient, 'set-auto-draft', { league_id: leagueId, team_id: ownerTeam, enabled: true })).error)
        assertExists((await invokeFunction(client, 'set-auto-draft', { league_id: leagueId, team_id: memberTeam, mode: 'popular' })).error)
      })

      await t.step('the commissioner turns it on for a member, who sees who did and what comes next', async () => {
        const { error } = await invokeFunction(client, 'set-auto-draft', { league_id: leagueId, team_id: memberTeam, enabled: true })
        assertEquals(error, null)
        const { data } = await invokeFunction<{
          enabled: boolean; set_by_commissioner: boolean; mode: string
          next_picks: Array<{ tmdb_id: number; reason: unknown }>
        }>(secondClient, 'get-auto-draft', { league_id: leagueId })
        assertEquals([data?.enabled, data?.set_by_commissioner, data?.mode], [true, true, 'wishlist'])
        assertEquals(data?.next_picks.map((pick) => pick.tmdb_id), ranking)
        assertEquals(data?.next_picks[0].reason, { type: 'ranked', rank: 1 })
        const { data: notes } = await service.from('notifications').select('title').eq('league_id', leagueId).eq('user_id', memberId)
        assert(notes?.some((note) => note.title === 'Auto-draft is on for you'))
        // League-mates see the switch, never the mode.
        const { data: visible } = await client.from('team_auto_draft').select('enabled').eq('team_id', memberTeam)
        assertEquals(visible, [{ enabled: true }])
        assertExists((await client.from('team_auto_draft').select('mode').eq('team_id', memberTeam)).error)
      })

      await t.step("the bot takes the member's first ranked movie once their turn comes", async () => {
        const { error } = await invokeFunction(client, 'draft-pick', { league_id: leagueId, tmdb_id: baseId + 1 })
        assertEquals(error, null)
        // Hosted functions also start the bot after the pick itself; the local
        // runtime ends such background work with the request, so run the cron.
        assertEquals((await service.functions.invoke('process-auto-drafts')).error, null)
        const readPick = async () => (await service.from('draft_picks').select('auto_drafted, movies(tmdb_id)')
          .eq('league_id', leagueId).eq('team_id', memberTeam).order('picked_at').limit(1)).data?.[0]
        await waitFor(async () => Boolean(await readPick()), 25_000, 500)
        const pick = await readPick()
        assertEquals(pick?.auto_drafted, true)
        assertEquals((pick?.movies as unknown as { tmdb_id: number }).tmdb_id, ranking[0])
      })

      await t.step('the member can turn it off again', async () => {
        assertEquals((await invokeFunction(secondClient, 'set-auto-draft', { league_id: leagueId, team_id: memberTeam, enabled: false })).error, null)
        const { data } = await invokeFunction<{ enabled: boolean }>(secondClient, 'get-auto-draft', { league_id: leagueId })
        assertEquals(data?.enabled, false)
      })
    } finally {
      if (flagBefore) await service.from('feature_flags').update(flagBefore).eq('key', 'auto_draft')
      await service.from('wishlisted_movies').delete().eq('user_id', memberId).in('tmdb_id', [...movies, late])
      await factory.cleanup()
    }
  },
})
