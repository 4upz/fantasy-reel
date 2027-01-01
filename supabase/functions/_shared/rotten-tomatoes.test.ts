import { assertEquals } from '@std/assert'
import { createMockDbClient, stubFetch, type MockDb } from './_mock-client.ts'
import { backfillRottenTomatoesPages, rottenTomatoesUrl, saveRottenTomatoesPage } from './rotten-tomatoes.ts'
import { fetchMDBListRatings } from './scoring.ts'

const mdblist = (ratings: unknown[]) => new Response(JSON.stringify({ title: 'X', ratings }), { status: 200 })

async function pathFor(ratings: unknown[]) {
  const { restore } = stubFetch(() => mdblist(ratings))
  try {
    return (await fetchMDBListRatings(1, 'key')).rt_path
  } finally {
    restore()
  }
}

Deno.test('fetchMDBListRatings reads the Rotten Tomatoes page', async (t) => {
  await t.step('from a path or a full address', async () => {
    for (const url of ['/m/jaws', 'm/jaws', '/m/jaws/', 'https://www.rottentomatoes.com/m/jaws']) {
      assertEquals(await pathFor([{ source: 'tomatoes', value: 97, score: 97, votes: 160, url }]), '/m/jaws')
    }
  })

  await t.step('before there is a score, and from the audience entry', async () => {
    assertEquals(await pathFor([{ source: 'tomatoes', value: null, score: null, votes: null, url: '/m/dune_3' }]), '/m/dune_3')
    assertEquals(await pathFor([{ source: 'tomatoes', url: null }, { source: 'popcorn', url: '/m/jaws' }]), '/m/jaws')
  })

  await t.step('and drops anything that is not a movie page there', async () => {
    for (const url of [null, 99, '', '/tv/lost', 'https://evil.test/m/jaws', '/m/../login', '/m/a?b=c', 'javascript:alert(1)']) {
      assertEquals(await pathFor([{ source: 'tomatoes', value: 97, score: 97, votes: 160, url }]), null)
    }
    assertEquals(await pathFor([{ source: 'imdb', value: 8, score: 80, votes: 5, url: '/m/jaws' }]), null)
  })
})

Deno.test('a saved page is served, and a later miss does not erase it', async () => {
  const db: MockDb = { rotten_tomatoes_pages: [] }
  const client = createMockDbClient(db)
  assertEquals(await rottenTomatoesUrl(client, 1), null)
  await saveRottenTomatoesPage(client, 1, '/m/jaws')
  await saveRottenTomatoesPage(client, 1, null)
  assertEquals(await rottenTomatoesUrl(client, 1), 'https://www.rottentomatoes.com/m/jaws')
  await saveRottenTomatoesPage(client, 1, '/m/jaws_1975')
  assertEquals(await rottenTomatoesUrl(client, 1), 'https://www.rottentomatoes.com/m/jaws_1975')
})

Deno.test('a failed read means no link, not an error', async () => {
  const broken = { from: () => { throw new Error('down') } }
  assertEquals(await rottenTomatoesUrl(broken, 1), null)
  await saveRottenTomatoesPage(broken, 1, '/m/jaws')
})

Deno.test('backfill', async (t) => {
  const seed = (): MockDb => ({
    movies_missing_rotten_tomatoes_page: [{ tmdb_id: 1 }, { tmdb_id: 2 }, { tmdb_id: 3 }],
    rotten_tomatoes_pages: [],
  })
  const respond = (third: Response) => (url: string) => {
    if (url.includes('/movie/1?')) return mdblist([{ source: 'tomatoes', value: 97, score: 97, votes: 160, url: '/m/jaws' }])
    if (url.includes('/movie/2?')) return new Response('{}', { status: 404 })
    return third
  }

  await t.step('saves pages, marks misses as checked, and stops when MDBList refuses', async () => {
    const db = seed()
    const { restore } = stubFetch(respond(new Response('{}', { status: 401 })))
    try {
      assertEquals(await backfillRottenTomatoesPages(createMockDbClient(db), 'key', Date.now()), { checked: 2, found: 1 })
    } finally {
      restore()
    }
    assertEquals(db.rotten_tomatoes_pages.map((r) => [r.tmdb_id, r.path]), [[1, '/m/jaws'], [2, null]])
  })

  await t.step('looks nothing up when the run has used its time', async () => {
    const { calls, restore } = stubFetch(respond(mdblist([])))
    try {
      assertEquals(await backfillRottenTomatoesPages(createMockDbClient(seed()), 'key', Date.now() - 60_000), { checked: 0, found: 0 })
      assertEquals(calls.length, 0)
    } finally {
      restore()
    }
  })
})
