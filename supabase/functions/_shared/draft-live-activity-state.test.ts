import { assertEquals } from '@std/assert'
import { type DraftLeagueSnapshot, draftActivityStates, orderAt, relevanceScore, swiftDate } from './draft-live-activity-state.ts'

/**
 * The fixture is shared with the iOS app's `DraftActivityStateTests`, which
 * must build exactly these states from the same draft. Change both together.
 */
const fixture = JSON.parse(await Deno.readTextFile(new URL('./fixtures/draft-live-activity.json', import.meta.url))) as {
  cases: { name: string; now: string; snapshot: DraftLeagueSnapshot; expected: Record<string, unknown> }[]
}

for (const c of fixture.cases) {
  Deno.test(`draft activity state: ${c.name}`, () => {
    const states = draftActivityStates(c.snapshot, new Date(c.now))
    assertEquals(Object.fromEntries(states), c.expected)
  })
}

Deno.test('snake order: the draft runs forward first, counterpicks backward first', () => {
  assertEquals([0, 1, 2, 3, 4, 5].map((i) => orderAt(i, 3, 'draft')), [1, 2, 3, 3, 2, 1])
  assertEquals([0, 1, 2, 3, 4, 5].map((i) => orderAt(i, 3, 'counterpick')), [3, 2, 1, 1, 2, 3])
})

Deno.test('dates use Swift’s reference date, as Codable decodes them', () => {
  assertEquals(swiftDate('2001-01-01T00:00:00Z'), 0)
  assertEquals(swiftDate('2027-01-02T20:00:00Z'), 820_612_800)
})

Deno.test('the league where your turn is closest ranks first', () => {
  const base = { phase: 'draft', pickNumber: 1, totalPicks: 8, round: 1, turnStartedAt: 0 } as const
  assertEquals(relevanceScore({ ...base, status: 'onClock', picksUntilYou: 0 }), 100)
  assertEquals(relevanceScore({ ...base, status: 'picking', picksUntilYou: 4 }), 80)
  assertEquals(relevanceScore({ ...base, status: 'picking' }), 10)
})

Deno.test('the waiting state is the same from one minute to the next, so it is pushed once', () => {
  const waiting = fixture.cases.find((c) => c.name.startsWith('waiting'))!
  const now = new Date(waiting.now)
  const later = new Date(now.getTime() + 60_000)
  assertEquals(
    JSON.stringify(Object.fromEntries(draftActivityStates(waiting.snapshot, now))),
    JSON.stringify(Object.fromEntries(draftActivityStates(waiting.snapshot, later))),
  )
})
