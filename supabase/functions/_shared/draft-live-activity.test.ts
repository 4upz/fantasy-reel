import { assertEquals } from '@std/assert'
import { startKey } from './draft-live-activity.ts'
import type { DraftActivityState } from './draft-live-activity-state.ts'

const at = (status: DraftActivityState['status'], pickNumber: number, phase: DraftActivityState['phase'] = 'draft'): DraftActivityState =>
  ({ status, phase, pickNumber, totalPicks: 24, round: 1, turnStartedAt: 0 })

Deno.test('push-to-start only at the start, a phase beginning, or on the clock', () => {
  assertEquals(startKey(at('waiting', 0, 'waiting'), '2027-01-02T20:00:00Z'), 'waiting:2027-01-02T20:00:00Z')
  assertEquals(startKey(at('upNext', 1), null), 'draft:start')
  assertEquals(startKey(at('picking', 1, 'counterpick'), null), 'counterpick:start')
  assertEquals(startKey(at('onClock', 1), null), 'draft:turn:1')
  assertEquals(startKey(at('onClock', 14), null), 'draft:turn:14')
  // Up next no longer restarts an expired activity: one alert per turn is enough.
  assertEquals(startKey(at('upNext', 13), null), null)
  assertEquals(startKey(at('picking', 5), null), null)
  assertEquals(startKey(at('autoPicking', 14), null), null)
  assertEquals(startKey(at('done', 0, 'done'), null), null)
})
