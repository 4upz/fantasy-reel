import { describe, it, expect, vi, beforeEach } from 'vitest'
import { edgeFunctionBodies, makeProjection, stubEdgeFunctions } from '../_test/helpers.js'
import { clearFunctionCaches, type MovieProjection } from './functions-client.js'
import { fetchProjections, formatProjection } from './projections.js'

const projection = (overrides: Record<string, unknown> = {}) => makeProjection(1, overrides) as MovieProjection

describe('formatProjection', () => {
  it('shows a tight range', () => {
    expect(formatProjection(projection())).toBe('Proj. 66–79%')
  })

  it('falls back to the point estimate, flagged, when the range is wider than 15 points', () => {
    expect(formatProjection(projection({ range50: [55, 80.5] }))).toBe('Proj. 72% · Low confidence')
    expect(formatProjection(projection({ low_confidence: true }))).toBe('Proj. 72% · Low confidence')
  })

  it('shows one number when the range rounds to a single value', () => {
    expect(formatProjection(projection({ range50: [71.8, 72.2] }))).toBe('Proj. 72%')
  })

  it('prefers early reviews, then says when there is not enough history', () => {
    expect(formatProjection(projection({ early_rt: { score: 87.6, reviews: 24 } }))).toBe('Early RT 88% (24 reviews)')
    expect(formatProjection(projection({ early_rt: { score: 100, reviews: 1 } }))).toBe('Early RT 100% (1 review)')
    expect(formatProjection(projection({ insufficient_history: true }))).toBe('Proj. not enough history yet')
  })
})

describe('fetchProjections', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    clearFunctionCaches()
  })

  it('returns only the movies that have a projection', async () => {
    const fetchMock = stubEdgeFunctions({
      'get-movie-projections': { enabled: true, model_version: 3, projections: { 1: makeProjection(1), 2: null } },
    })

    const projections = await fetchProjections('league-1', [1, 2, 1])

    expect([...projections.keys()]).toEqual([1])
    expect(edgeFunctionBodies(fetchMock, 'get-movie-projections')).toEqual([{ league_id: 'league-1', tmdb_ids: [1, 2] }])
  })

  it('is empty when the league is not in the Beta or the call fails', async () => {
    stubEdgeFunctions({ 'get-movie-projections': { enabled: false } })
    expect((await fetchProjections('league-1', [1])).size).toBe(0)

    clearFunctionCaches()
    stubEdgeFunctions({})
    expect((await fetchProjections('league-1', [1])).size).toBe(0)
  })

  it('makes no call with nothing to ask for', async () => {
    const fetchMock = stubEdgeFunctions({})
    expect((await fetchProjections('league-1', [])).size).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
