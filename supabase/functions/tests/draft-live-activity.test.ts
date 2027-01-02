/**
 * Draft Live Activities against the local database: registering tokens, who
 * gets a push-to-start and when, updates only on change, and ending. APNs is
 * a stubbed fetch, and the sync runs in-process so the flag cache can be
 * cleared instead of waited out.
 */
import { assert, assertEquals } from '@std/assert'
import { createTestFactory, getServiceClient, getUserId, invokeFunction, uniqueName } from './_setup.ts'
import { syncDraftLiveActivities } from '../_shared/draft-live-activity.ts'
import { clearFlagCache } from '../_shared/feature-flags.ts'
import type { ApnsTokenSigner } from '../_shared/push-notifications.ts'

const CREDENTIALS = { keyP8: 'unused', keyId: 'KEY', teamId: 'TEAM' }
const signer = { token: () => Promise.resolve('jwt'), reset: () => Promise.resolve() } as unknown as ApnsTokenSigner

interface Sent {
  token: string
  priority: string
  topic: string
  aps: Record<string, unknown>
}

function apns(status = 200, reason?: string) {
  const sent: Sent[] = []
  const fetchImpl = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const headers = init?.headers as Record<string, string>
    sent.push({
      token: url.split('/').at(-1)!,
      priority: headers['apns-priority'],
      topic: headers['apns-topic'],
      aps: JSON.parse(String(init?.body)).aps,
    })
    return Promise.resolve(new Response(reason ? JSON.stringify({ reason }) : null, { status }))
  }) as typeof fetch
  return { sent, fetchImpl }
}

const hex = (seed: string) => seed.repeat(64).slice(0, 64)

Deno.test({
  name: 'draft live activities',
  sanitizeResources: false,
  sanitizeOps: false,
  fn: async (t) => {
    const { client, secondClient, factory } = await createTestFactory()
    const service = getServiceClient()
    const { data: flagBefore } = await service.from('feature_flags').select('enabled, config').eq('key', 'draft_live_activity').single()
    const ownerId = await getUserId(client)
    const memberId = await getUserId(secondClient)
    const ownerStart = hex('a1')
    const memberStart = hex('b2')
    const ownerActivity = hex('c3')
    const tmdbId = 1_980_000_000 + Math.floor(Math.random() * 1_000_000)
    const sync = (leagueId: string, fetchImpl: typeof fetch) =>
      syncDraftLiveActivities(service, leagueId, CREDENTIALS, { fetchImpl, signer })

    try {
      const leagueId = await factory.createDraftingLeague(uniqueName('live-activity'))
      await service.from('leagues').update({ season_end: new Date(Date.now() + 200 * 86400_000).toISOString().slice(0, 10) }).eq('id', leagueId)

      await t.step('tokens register only for members, through the RPCs', async () => {
        assertEquals((await client.rpc('register_live_activity_start_token', { p_token: ownerStart, p_environment: 'sandbox', p_bundle_id: 'com.fantasyreel.ios' })).error, null)
        assertEquals((await secondClient.rpc('register_live_activity_start_token', { p_token: memberStart, p_environment: 'sandbox', p_bundle_id: 'com.fantasyreel.ios' })).error, null)
        const stranger = await secondClient.rpc('register_live_activity_token', {
          p_league_id: crypto.randomUUID(), p_token: hex('d4'), p_environment: 'sandbox', p_bundle_id: 'com.fantasyreel.ios',
        })
        assertEquals(stranger.error?.message, 'Only league members can follow this draft')
        const { error: readError, data: leaked } = await client.from('live_activity_tokens').select('id')
        assert(readError !== null || (leaked ?? []).length === 0, 'clients must not read tokens')
      })

      await t.step('nothing is pushed while the flag is off', async () => {
        await service.from('feature_flags').update({ enabled: false }).eq('key', 'draft_live_activity')
        clearFlagCache()
        const { sent, fetchImpl } = apns()
        await sync(leagueId, fetchImpl)
        assertEquals(sent.length, 0)
      })

      await service.from('feature_flags').update({ enabled: true, config: {} }).eq('key', 'draft_live_activity')
      clearFlagCache()

      await t.step('the draft start starts an activity for each player, once', async () => {
        const { sent, fetchImpl } = apns()
        const summary = await sync(leagueId, fetchImpl)
        assertEquals(summary.started, 2)
        const owner = sent.find((s) => s.token === ownerStart)!
        assertEquals(owner.topic, 'com.fantasyreel.ios.push-type.liveactivity')
        assertEquals(owner.priority, '10')
        assertEquals(owner.aps.event, 'start')
        assertEquals(owner.aps['attributes-type'], 'DraftActivityAttributes')
        assertEquals(owner.aps['input-push-token'], 1)
        assertEquals((owner.aps['content-state'] as { status: string }).status, 'onClock')
        assertEquals((owner.aps.alert as { title: string }).title, 'You\'re on the clock')
        const member = sent.find((s) => s.token === memberStart)!
        assertEquals((member.aps['content-state'] as { status: string }).status, 'upNext')

        const again = apns()
        assertEquals((await sync(leagueId, again.fetchImpl)).started, 0)
      })

      await t.step('a running activity gets updates only when its state changes', async () => {
        assertEquals((await client.rpc('register_live_activity_token', {
          p_league_id: leagueId, p_token: ownerActivity, p_environment: 'sandbox', p_bundle_id: 'com.fantasyreel.ios',
        })).error, null)
        const first = apns()
        await sync(leagueId, first.fetchImpl)
        assertEquals(first.sent.map((s) => [s.token, s.aps.event, s.priority]), [[ownerActivity, 'update', '10']])
        const second = apns()
        await sync(leagueId, second.fetchImpl)
        assertEquals(second.sent.length, 0)

        await factory.cacheDraftMovie(tmdbId, { release_date: new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10), title: 'Live Activity Movie' })
        const pick = await invokeFunction(client, 'draft-pick', { league_id: leagueId, tmdb_id: tmdbId, expected_pick: 1, request_id: crypto.randomUUID() })
        assertEquals(pick.error ?? null, null)
        const third = apns()
        await sync(leagueId, third.fetchImpl)
        const update = third.sent.find((s) => s.token === ownerActivity)!
        const state = update.aps['content-state'] as Record<string, unknown>
        assertEquals(state.status, 'picking')
        assertEquals(state.lastPickTitle, 'Live Activity Movie')
        assertEquals(update.priority, '5')
      })

      await t.step('switching it off ends the activity and starts nothing', async () => {
        await service.from('push_preferences').upsert({ user_id: ownerId, draft_live_activity: false })
        const { sent, fetchImpl } = apns()
        const summary = await sync(leagueId, fetchImpl)
        assertEquals(sent.map((s) => [s.token, s.aps.event, s.aps['dismissal-date']]), [[ownerActivity, 'end', 0]])
        assertEquals(summary.ended, 1)
        const { count } = await service.from('live_activity_tokens').select('id', { count: 'exact', head: true }).eq('token', ownerActivity)
        assertEquals(count, 0)
        await service.from('push_preferences').update({ draft_live_activity: true }).eq('user_id', ownerId)
      })

      await t.step('out of time, nothing is sent; the next run catches up', async () => {
        await service.from('live_activity_starts').delete().eq('league_id', leagueId)
        const late = apns()
        await syncDraftLiveActivities(service, leagueId, CREDENTIALS, { fetchImpl: late.fetchImpl, signer, deadline: Date.now() })
        assertEquals(late.sent.length, 0)
        const { count } = await service.from('live_activity_starts').select('key', { count: 'exact', head: true }).eq('league_id', leagueId)
        assertEquals(count, 0)
      })

      await t.step('a start that reaches no phone is tried again', async () => {
        const failing = apns(500, 'InternalServerError')
        assertEquals((await sync(leagueId, failing.fetchImpl)).started, 0)
        assert(failing.sent.length > 0)
        const retry = apns()
        assert((await sync(leagueId, retry.fetchImpl)).started > 0)
        await service.from('live_activity_starts').delete().eq('league_id', leagueId)
      })

      await t.step('an on-the-clock start replaces the your-turn push', async () => {
        await service.from('live_activity_starts').delete().eq('league_id', leagueId)
        // The phone that gets the start, and an iPad with no Live Activities.
        const { data: devices } = await service.from('push_devices').insert([
          { user_id: memberId, token: hex('e5'), environment: 'sandbox', bundle_id: 'com.fantasyreel.ios' },
          { user_id: memberId, token: hex('e6'), environment: 'sandbox', bundle_id: 'com.fantasyreel.ios' },
        ]).select('id, token')
        const { data: note } = await service.from('notifications')
          .insert({ user_id: memberId, league_id: leagueId, type: 'draft_turn', title: 'You\'re on the clock', body: 'Your pick.' })
          .select('id').single()
        try {
          const { sent, fetchImpl } = apns()
          await sync(leagueId, fetchImpl)
          const start = sent.find((s) => s.token === memberStart)!
          assertEquals([start.aps.event, (start.aps['content-state'] as { status: string }).status], ['start', 'onClock'])
          const statusNow = async () => (await service.from('push_outbox').select('status').eq('notification_id', note!.id)).data?.map((r) => r.status)
          // Sent, but not yet shown: nothing is skipped on the phone's word.
          assertEquals(await statusNow(), ['pending', 'pending'])
          // The activity appeared on the phone (e5) and registered.
          assertEquals((await secondClient.rpc('register_live_activity_token', {
            p_league_id: leagueId, p_token: hex('e7'), p_environment: 'sandbox', p_bundle_id: 'com.fantasyreel.ios', p_device_token: hex('e5'),
          })).error, null)
          const { data: rows } = await service.from('push_outbox').select('status, device_id').eq('notification_id', note!.id)
          const statusOf = (token: string) => rows?.find((r) => r.device_id === devices?.find((d) => d.token === token)?.id)?.status
          assertEquals([statusOf(hex('e5')), statusOf(hex('e6'))], ['skipped', 'pending'])
        } finally {
          await service.from('notifications').delete().eq('id', note!.id)
          await service.from('push_devices').delete().in('id', (devices ?? []).map((d) => d.id))
          await service.from('live_activity_tokens').delete().eq('token', hex('e7'))
          await service.from('live_activity_starts').delete().eq('league_id', leagueId)
        }
      })

      await t.step('a player who swiped it away gets no new one for this draft', async () => {
        // An activity the server no longer holds (it ended it) doesn't count as a swipe.
        assertEquals((await secondClient.rpc('dismiss_live_activity', { p_league_id: leagueId, p_token: hex('f7') })).error, null)
        const { count: ignored } = await service.from('live_activity_starts').select('key', { count: 'exact', head: true })
          .eq('league_id', leagueId).eq('key', 'dismissed')
        assertEquals(ignored, 0)

        await secondClient.rpc('register_live_activity_token', {
          p_league_id: leagueId, p_token: hex('f6'), p_environment: 'sandbox', p_bundle_id: 'com.fantasyreel.ios',
          p_started_at: new Date(Date.now() - 9 * 3600_000).toISOString(),
        })
        // Found missing at launch, but old enough that iOS's 8 hours ended it: not a swipe.
        assertEquals((await secondClient.rpc('dismiss_live_activity', { p_league_id: leagueId, p_token: hex('f6'), p_missing: true })).error, null)
        const { count: expired } = await service.from('live_activity_starts').select('key', { count: 'exact', head: true })
          .eq('league_id', leagueId).eq('key', 'dismissed')
        assertEquals(expired, 0)
        assertEquals((await secondClient.rpc('dismiss_live_activity', { p_league_id: leagueId, p_token: hex('f6') })).error, null)
        const { sent, fetchImpl } = apns()
        assertEquals((await sync(leagueId, fetchImpl)).started, 0)
        assertEquals(sent.filter((s) => s.token === memberStart).length, 0)
        await service.from('live_activity_starts').delete().eq('league_id', leagueId)
      })

      await t.step('a dead start token is forgotten', async () => {
        await service.from('live_activity_starts').delete().eq('league_id', leagueId)
        const { fetchImpl } = apns(410, 'Unregistered')
        await sync(leagueId, fetchImpl)
        // Only the member is due a start (on the clock for pick 2).
        const { data } = await service.from('live_activity_start_tokens').select('token').in('token', [ownerStart, memberStart])
        assertEquals(data?.map((r) => r.token), [ownerStart])
      })

      await t.step('sign-out removes the phone’s tokens', async () => {
        await secondClient.rpc('register_live_activity_start_token', { p_token: memberStart, p_environment: 'sandbox', p_bundle_id: 'com.fantasyreel.ios' })
        assertEquals((await secondClient.rpc('unregister_live_activity_tokens', { p_tokens: [memberStart] })).error, null)
        const { count } = await service.from('live_activity_start_tokens').select('id', { count: 'exact', head: true }).eq('user_id', memberId)
        assertEquals(count, 0)
      })
    } finally {
      await service.from('feature_flags').update(flagBefore ?? { enabled: false, config: {} }).eq('key', 'draft_live_activity')
      clearFlagCache()
      await service.from('live_activity_start_tokens').delete().in('user_id', [ownerId, memberId])
      await service.from('push_preferences').update({ draft_live_activity: true }).eq('user_id', ownerId)
      await factory.cleanup()
    }
  },
})
