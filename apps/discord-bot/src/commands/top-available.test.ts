import { describe, it, expect, vi, beforeEach } from 'vitest'
import { makeInteraction, makeProjection, mockSupabase, stubEdgeFunctions } from '../_test/helpers.js'

vi.mock('../supabase.js', () => ({ getSupabase: vi.fn() }))

import { topAvailable } from './top-available.js'
import { clearFunctionCaches } from '../utils/functions-client.js'

function mockFetchOk(results: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ page: 1, total_pages: 1, total_results: results.length, results }),
    })
  )
}

const linkedChannel = {
  data: { league_id: 'league-1', leagues: { name: 'Blockbusters', status: 'active' } },
}

describe('/top-available', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    // Every test below calls browseMovies with the same options, so without
    // clearing the cache only the first test's fetch stub would ever run.
    clearFunctionCaches()
  })

  it('replies with a friendly message when the channel is not linked', async () => {
    mockSupabase({ tables: { discord_channels: { data: null } } })
    const interaction = makeInteraction()

    await topAvailable.execute(interaction)

    expect(interaction.editReply).toHaveBeenCalledWith(expect.stringContaining('not linked to a league'))
  })

  it('adds projected scores (Beta) when the league is in the Beta', async () => {
    mockSupabase({ tables: { discord_channels: linkedChannel, team_holdings: { data: [] }, movies: { data: [] } } })
    const results = [
      { tmdb_id: 300, title: 'Free Agent', release_date: '2026-09-05', poster_url: null },
      { tmdb_id: 400, title: 'No Projection', release_date: '2026-09-06', poster_url: null },
    ]
    stubEdgeFunctions({
      'browse-movies': { page: 1, total_pages: 1, total_results: 2, results },
      'get-movie-projections': {
        enabled: true,
        model_version: 3,
        projections: { 300: makeProjection(300, { early_rt: { score: 91, reviews: 12 } }), 400: null },
      },
    })
    const interaction = makeInteraction()

    await topAvailable.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toContain('1. **Free Agent** -- Sep 5, 2026 · Early RT 91% (12 reviews)')
    expect(embed.description).toMatch(/2\. \*\*No Projection\*\* -- Sep 6, 2026$/)
    expect(embed.footer.text).toContain('never count toward your total')
  })

  it('excludes rostered movies and shows the top available ones', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        team_holdings: { data: [{ tmdb_id: 100 }, { tmdb_id: 200 }] },
      },
    })
    mockFetchOk([
      { tmdb_id: 100, title: 'Already Rostered', release_date: '2026-09-01', poster_url: null },
      { tmdb_id: 300, title: 'Free Agent', release_date: '2026-09-05', poster_url: null },
    ])
    const interaction = makeInteraction()

    await topAvailable.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toContain('Free Agent')
    expect(embed.description).not.toContain('Already Rostered')
  })

  it('excludes movies that already have a score, which are locked against bids', async () => {
    const client = mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        team_holdings: { data: [] },
        movies: { data: [{ tmdb_id: 400 }] },
      },
    })
    mockFetchOk([
      { tmdb_id: 400, title: 'Already Scored', release_date: '2026-11-01', poster_url: null },
      { tmdb_id: 500, title: 'Still Open', release_date: '2026-11-05', poster_url: null },
    ])
    const interaction = makeInteraction()

    await topAvailable.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toContain('Still Open')
    expect(embed.description).not.toContain('Already Scored')
    const scoredQuery = client.getBuilder('movies')
    expect(scoredQuery.in).toHaveBeenCalledWith('tmdb_id', [400, 500])
    expect(scoredQuery.not).toHaveBeenCalledWith('fantasy_points', 'is', null)
  })

  it('reports a failed score lookup rather than listing locked movies', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        team_holdings: { data: [] },
        movies: { error: { message: 'db down' } },
      },
    })
    mockFetchOk([{ tmdb_id: 500, title: 'Still Open', release_date: '2026-11-05', poster_url: null }])
    const interaction = makeInteraction()

    await topAvailable.execute(interaction)

    expect(interaction.editReply).toHaveBeenCalledWith(expect.stringContaining('Failed to load top available movies'))
  })

  it('shows an empty state when nothing is available', async () => {
    mockSupabase({
      tables: { discord_channels: linkedChannel, team_holdings: { data: [] } },
    })
    mockFetchOk([])
    const interaction = makeInteraction()

    await topAvailable.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toBe('No available movies found.')
  })

  it('replies with a friendly error when the movie data fetch fails', async () => {
    mockSupabase({
      tables: { discord_channels: linkedChannel, team_holdings: { data: [] } },
    })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
    const interaction = makeInteraction()

    await topAvailable.execute(interaction)

    expect(interaction.editReply).toHaveBeenCalledWith(expect.stringContaining('Failed to load movie data'))
  })
})
