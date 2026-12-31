import { assertEquals, assertRejects } from '@std/assert'
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { runAutoDraft } from './auto-draft.ts'
import { createLogger } from './logger.ts'

const log = createLogger('auto-draft-test')
const turn = (expected_pick: number, wait_ms = 0) => ({ phase: 'draft', team_id: 'team-1', user_id: 'user-1', mode: 'popular', expected_pick, wait_ms })

/** A league whose turns are handed out in order; null means a person is up. */
function league(turns: Array<ReturnType<typeof turn> | null>, commitErrors: Array<{ code: string; message: string } | null> = []) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = []
  const client = {
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args })
      if (name === 'get_auto_draft_turn') {
        const next = turns.length > 1 ? turns.shift() : turns[0]
        return Promise.resolve({ data: next ? [next] : [], error: null })
      }
      if (name === 'commit_auto_draft_pick') return Promise.resolve({ data: {}, error: commitErrors.shift() ?? null })
      return Promise.resolve({ data: true, error: null })
    },
    from() {
      const query = { select: () => query, eq: () => query, single: () => Promise.resolve({ data: { id: 'league-1', season_year: 2027 }, error: null }) }
      return query
    },
  } as unknown as SupabaseClient
  return { client, calls, commits: () => calls.filter((call) => call.name === 'commit_auto_draft_pick') }
}
const choose = () => Promise.resolve('movie-1')
const noSleep = () => Promise.resolve()

Deno.test('plays consecutive bot turns and stops when a person is up', async () => {
  const { client, commits } = league([turn(4), turn(5), null])
  assertEquals(await runAutoDraft(client, 'league-1', log, { choose, sleep: noSleep }), 2)
  assertEquals(commits().map((call) => call.args.p_expected_pick), [4, 5])
})

Deno.test('does nothing in a league where a person is up', async () => {
  const { client, calls } = league([null])
  assertEquals(await runAutoDraft(client, 'league-1', log, { choose }), 0)
  assertEquals(calls.length, 1)
})

Deno.test('waits out the pause, then reads the turn again before picking', async () => {
  const slept: number[] = []
  const { client, commits } = league([turn(1, 4200), null])
  await runAutoDraft(client, 'league-1', log, { choose, sleep: (ms) => { slept.push(ms); return Promise.resolve() } })
  assertEquals([slept, commits().length], [[4200], 0])
})

Deno.test('leaves a pause it has no time for to the next run', async () => {
  let slept = false
  const { client } = league([turn(1, 4200)])
  await runAutoDraft(client, 'league-1', log, { choose, deadline: Date.now() + 1000, sleep: () => { slept = true; return Promise.resolve() } })
  assertEquals(slept, false)
})

Deno.test('a lost race moves on to the new turn; endless ones give up', async () => {
  const conflict = { code: 'PT409', message: 'The draft has advanced. Review the latest turn.' }
  const raced = league([turn(1), turn(2), null], [conflict])
  assertEquals(await runAutoDraft(raced.client, 'league-1', log, { choose }), 1)
  const stuck = league([turn(1)], Array(20).fill(conflict))
  assertEquals(await runAutoDraft(stuck.client, 'league-1', log, { choose }), 0)
  assertEquals(stuck.commits().length, 5)
})

Deno.test('with nothing to pick, reports the turn once and leaves it open', async () => {
  const { client, calls, commits } = league([turn(7)])
  assertEquals(await runAutoDraft(client, 'league-1', log, { choose: () => Promise.resolve(null) }), 0)
  assertEquals(commits().length, 0)
  assertEquals(calls.at(-1), { name: 'report_auto_draft_stuck', args: { p_league_id: 'league-1', p_team_id: 'team-1', p_turn: 'draft:7', p_lookup_failed: false } })
})

Deno.test('a failed lookup or an unexpected database error ends the run without a pick', async () => {
  const down = league([turn(1)])
  await assertRejects(() => runAutoDraft(down.client, 'league-1', log, { choose: () => Promise.reject(new Error('TMDb is down')) }), Error, 'TMDb is down')
  assertEquals(down.calls.some((call) => call.name === 'report_auto_draft_stuck'), false)
  const overdue = league([turn(1, -11 * 60_000)])
  await assertRejects(() => runAutoDraft(overdue.client, 'league-1', log, { choose: () => Promise.reject(new Error('TMDb is down')) }), Error, 'TMDb is down')
  assertEquals([overdue.calls.at(-1)?.name, overdue.calls.at(-1)?.args.p_lookup_failed, overdue.commits().length], ['report_auto_draft_stuck', true, 0])
  const broken = league([turn(1)], [{ code: '57014', message: 'timeout' }])
  await assertRejects(() => runAutoDraft(broken.client, 'league-1', log, { choose }))
})
