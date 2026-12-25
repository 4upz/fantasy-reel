import { assertEquals } from '@std/assert'
import { movieReleaseDate, type TMDbReleaseDates } from './us-release-date.ts'

function releases(byCountry: Record<string, Array<[type: number, date: string]>>): TMDbReleaseDates {
  return {
    results: Object.entries(byCountry).map(([iso_3166_1, dates]) => ({
      iso_3166_1,
      release_dates: dates.map(([type, date]) => ({ type, release_date: `${date}T00:00:00.000Z`, certification: '' })),
    })),
  }
}

Deno.test('movieReleaseDate', async (t) => {
  await t.step('uses the US wide date over an earlier opening abroad', () => {
    // The Cat in the Hat (2026): Philippines on Wednesday, US that Friday.
    const dates = releases({ PH: [[3, '2026-11-04']], US: [[1, '2026-10-25'], [3, '2026-11-06']] })
    assertEquals(movieReleaseDate({ release_dates: dates, release_date: '2026-11-04' }), '2026-11-06')
  })

  await t.step('ignores a limited early screening days before the wide release', () => {
    // An IMAX early-access Tuesday is not when the movie came out.
    const dates = releases({ US: [[2, '2026-11-03'], [3, '2026-11-06']] })
    assertEquals(movieReleaseDate({ release_dates: dates, release_date: '2026-11-03' }), '2026-11-06')
  })

  await t.step('ignores a limited release after the wide one', () => {
    const dates = releases({ US: [[2, '2026-08-06'], [3, '2026-07-31']] })
    assertEquals(movieReleaseDate({ release_dates: dates, release_date: '2026-07-29' }), '2026-07-31')
  })

  await t.step('uses a platform release that opens limited a week or more before going wide', () => {
    const dates = releases({ US: [[1, '2026-01-23'], [2, '2026-11-20'], [3, '2026-12-04']] })
    assertEquals(movieReleaseDate({ release_dates: dates, release_date: '2026-11-19' }), '2026-11-20')
  })

  await t.step('uses a limited-only release', () => {
    const dates = releases({ US: [[2, '2026-03-06'], [4, '2026-03-20']] })
    assertEquals(movieReleaseDate({ release_dates: dates, release_date: '2026-03-05' }), '2026-03-06')
  })

  await t.step('uses the US digital premiere when there is no US theatrical run', () => {
    const dates = releases({ GB: [[3, '2026-01-20']], US: [[1, '2026-01-10'], [4, '2026-01-28']] })
    assertEquals(movieReleaseDate({ release_dates: dates, release_date: '2026-01-20' }), '2026-01-28')
  })

  await t.step('falls back to the primary date when TMDb lists no US release', () => {
    assertEquals(movieReleaseDate({ release_dates: releases({ JP: [[3, '2026-12-11']] }), release_date: '2026-12-11' }), '2026-12-11')
    assertEquals(movieReleaseDate({ release_dates: releases({ US: [[1, '2026-09-01']] }), release_date: '2026-12-11' }), '2026-12-11')
    assertEquals(movieReleaseDate({ release_dates: undefined, release_date: '2026-12-11' }), '2026-12-11')
    assertEquals(movieReleaseDate({ release_dates: undefined, release_date: '' }), null)
    assertEquals(movieReleaseDate({ release_dates: undefined, release_date: null }), null)
  })

  await t.step('takes the earliest of several US dates of a type', () => {
    const dates = releases({ US: [[3, '2026-07-10'], [3, '2026-07-03']] })
    assertEquals(movieReleaseDate({ release_dates: dates, release_date: '2026-07-01' }), '2026-07-03')
  })

  await t.step('uses the home date of an international movie whose US release trails it', () => {
    // The Apothecary Diaries film: out in Japan while the US date slipped to March.
    const dates = releases({ JP: [[3, '2026-12-11']], KR: [[3, '2027-01-20']], US: [[2, '2027-03-26']] })
    assertEquals(movieReleaseDate({ origin_country: ['JP'], release_dates: dates, release_date: '2026-12-11' }), '2026-12-11')
  })

  await t.step('ignores festivals at home, and openings in third countries', () => {
    const dates = releases({ FR: [[3, '2026-08-05']], PH: [[1, '2026-08-16'], [2, '2026-08-26']], US: [[2, '2026-08-28']] })
    assertEquals(movieReleaseDate({ origin_country: ['PH'], release_dates: dates, release_date: '2026-08-05' }), '2026-08-26')
  })

  await t.step('uses the earliest home date of a movie with several homes', () => {
    const dates = releases({ GB: [[3, '2027-08-06']], AU: [[3, '2027-08-05']], US: [[3, '2027-08-13']] })
    assertEquals(movieReleaseDate({ origin_country: ['GB', 'AU'], release_dates: dates }), '2027-08-05')
  })

  await t.step('keeps the US date of a movie the US is one home of', () => {
    const dates = releases({ GB: [[3, '2026-11-04']], US: [[3, '2026-11-06']] })
    assertEquals(movieReleaseDate({ origin_country: ['GB', 'US'], release_dates: dates, release_date: '2026-11-04' }), '2026-11-06')
  })

  await t.step('falls back to the US date when no home release is listed', () => {
    const dates = releases({ JP: [[1, '2026-10-28']], US: [[3, '2027-03-26']] })
    assertEquals(movieReleaseDate({ origin_country: ['JP'], release_dates: dates, release_date: '2026-10-28' }), '2027-03-26')
    assertEquals(movieReleaseDate({ origin_country: [], release_dates: dates, release_date: '2026-10-28' }), '2027-03-26')
  })
})
