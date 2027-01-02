import { describe, it, expect, vi, beforeEach } from 'vitest'
import { edgeFunctionBodies, makeInteraction, makeProjection, mockSupabase, stubEdgeFunctions } from '../_test/helpers.js'

vi.mock('../supabase.js', () => ({ getSupabase: vi.fn() }))

import { movie } from './movie.js'
import { clearFunctionCaches } from '../utils/functions-client.js'

function mockFetchOk(body: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(body) })
  )
}

const linkedChannel = {
  data: { league_id: 'league-1', leagues: { name: 'Blockbusters', status: 'active' } },
}

const searchResponse = {
  page: 1,
  total_pages: 1,
  total_results: 2,
  results: [
    { tmdb_id: 1, title: 'Movie One', overview: null, release_date: '2026-09-01', poster_url: null, vote_average: 7, popularity: 10, genre_ids: [] },
    { tmdb_id: 2, title: 'Movie One: Part Two', overview: null, release_date: '2027-01-01', poster_url: null, vote_average: 6, popularity: 5, genre_ids: [] },
  ],
}

describe('/movie', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    // Several tests below re-query the same title/prefix and expect that
    // test's own fetch stub to run, not a cached result from an earlier test.
    clearFunctionCaches()
  })

  it('looks up a movie by name and shows league roster context', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        movies: {
          data: {
            id: 'movie-uuid-1',
            title: 'Movie One',
            release_date: '2026-09-01',
            poster_url: null,
            fantasy_points: 12.5,
            combined_score: 75,
            reviews: [{ source: 'rotten_tomatoes', score: 75 }],
          },
        },
        team_holdings: { data: { team_name: 'Team A' } },
      },
    })
    mockFetchOk(searchResponse)
    const interaction = makeInteraction({ stringOptions: { name: 'Movie One' } })

    await movie.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.title).toContain('Movie One')
    expect(embed.description).toContain('Fantasy Points:** 12.5')
    expect(embed.description).not.toContain('counts once released')
    expect(embed.description).toContain('Owned by Team A')
    expect(embed.description).toContain('Movie One: Part Two')
  })

  it('links to the Rotten Tomatoes page, or a search when it is unknown', async () => {
    const describeWith = async (page: unknown, title: string) => {
      clearFunctionCaches()
      mockSupabase({
        tables: { discord_channels: linkedChannel, movies: { data: null }, rotten_tomatoes_pages: { data: page } },
      })
      mockFetchOk({ ...searchResponse, results: [{ ...searchResponse.results[0], title }] })
      const interaction = makeInteraction({ stringOptions: { name: title } })
      await movie.execute(interaction)
      return interaction.editReply.mock.calls[0][0].embeds[0].data.description
    }

    expect(await describeWith({ path: '/m/movie_one' }, 'Movie One')).toContain(
      '[View on Rotten Tomatoes](https://www.rottentomatoes.com/m/movie_one)'
    )
    expect(await describeWith(null, 'Movie (One) & Co')).toContain(
      '[Search Rotten Tomatoes](https://www.rottentomatoes.com/search?search=Movie%20%28One%29%20%26%20Co)'
    )
  })

  it('shows the linked season\'s points under its 90+ rule', async () => {
    mockSupabase({
      tables: {
        discord_channels: {
          data: { league_id: 'league-1', leagues: { name: 'Blockbusters', status: 'active', double_points_over_90: true } },
        },
        movies: {
          data: {
            id: 'movie-uuid-1',
            title: 'Movie One',
            release_date: '2026-09-01',
            poster_url: null,
            fantasy_points: 35,
            combined_score: 95,
            reviews: [{ source: 'rotten_tomatoes', score: 95 }],
          },
        },
        team_holdings: { data: null },
      },
    })
    mockFetchOk(searchResponse)
    const interaction = makeInteraction({ stringOptions: { name: 'Movie One' } })

    await movie.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toContain('Fantasy Points:** 40')
  })

  it('marks a pre-release score as not counted yet', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        movies: {
          data: {
            id: 'movie-uuid-1',
            title: 'Movie One',
            release_date: '2099-06-01',
            poster_url: null,
            fantasy_points: 24,
            combined_score: 84,
            reviews: [{ source: 'rotten_tomatoes', score: 84 }],
          },
        },
        team_holdings: { data: { team_name: 'Team A' } },
      },
    })
    mockFetchOk({
      ...searchResponse,
      results: [{ ...searchResponse.results[0], release_date: '2099-06-01' }],
    })
    const interaction = makeInteraction({ stringOptions: { name: 'Movie One' } })

    await movie.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toContain('**Fantasy Points:** 24 (counts once released)')
  })

  it('shows a projected score (Beta) for an unscored, unreleased movie, projecting it on view', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        movies: { data: null },
        team_holdings: { data: null },
      },
    })
    const upcoming = { ...searchResponse, results: [{ ...searchResponse.results[0], release_date: '2099-06-01' }] }
    const fetchMock = stubEdgeFunctions({
      'search-movies': upcoming,
      'get-movie-projections': { enabled: true, model_version: 3, projections: { 1: makeProjection(1, { low_confidence: true }) } },
    })
    const interaction = makeInteraction({ stringOptions: { name: 'Movie One' } })

    await movie.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toContain('**Projected Score (Beta):** Proj. 72% · Low confidence')
    expect(embed.footer.text).toContain('never count toward your total')
    expect(edgeFunctionBodies(fetchMock, 'get-movie-projections')).toEqual([{ league_id: 'league-1', tmdb_ids: [1], compute: true }])
  })

  it('reads exactly as before for a league outside the projections Beta', async () => {
    mockSupabase({ tables: { discord_channels: linkedChannel, movies: { data: null }, team_holdings: { data: null } } })
    const upcoming = { ...searchResponse, results: [{ ...searchResponse.results[0], release_date: '2099-06-01' }] }
    stubEdgeFunctions({ 'search-movies': upcoming, 'get-movie-projections': { enabled: false } })
    const interaction = makeInteraction({ stringOptions: { name: 'Movie One' } })

    await movie.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).not.toContain('Projected')
    expect(embed.footer).toBeUndefined()
  })

  it('asks for no projection once a movie has a score, or outside a linked channel', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        movies: { data: { id: 'm1', title: 'Movie One', release_date: '2099-06-01', poster_url: null, fantasy_points: 24, combined_score: 84, reviews: [] } },
        team_holdings: { data: null },
      },
    })
    let fetchMock = stubEdgeFunctions({ 'search-movies': searchResponse })
    await movie.execute(makeInteraction({ stringOptions: { name: 'Movie One' } }))
    expect(edgeFunctionBodies(fetchMock, 'get-movie-projections')).toEqual([])

    clearFunctionCaches()
    mockSupabase({ tables: { discord_channels: { data: null }, movies: { data: null } } })
    fetchMock = stubEdgeFunctions({ 'search-movies': searchResponse })
    await movie.execute(makeInteraction({ stringOptions: { name: 'Movie One' } }))
    expect(edgeFunctionBodies(fetchMock, 'get-movie-projections')).toEqual([])
  })

  it('still resolves the movie when the channel is not linked, without roster context', async () => {
    mockSupabase({ tables: { discord_channels: { data: null } } })
    mockFetchOk(searchResponse)
    const interaction = makeInteraction({ stringOptions: { name: 'Movie One' } })

    await movie.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.title).toContain('Movie One')
    expect(embed.description).toContain('Link this channel with /set-league')
  })

  it('shows an empty state when no movies match', async () => {
    mockSupabase({ tables: { discord_channels: linkedChannel } })
    mockFetchOk({ page: 1, total_pages: 1, total_results: 0, results: [] })
    const interaction = makeInteraction({ stringOptions: { name: 'Nonexistent Movie' } })

    await movie.execute(interaction)

    expect(interaction.editReply).toHaveBeenCalledWith(expect.stringContaining('No movies found matching'))
  })

  it('replies with a friendly error when the search fetch fails', async () => {
    mockSupabase({ tables: { discord_channels: linkedChannel } })
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
    const interaction = makeInteraction({ stringOptions: { name: 'Movie One' } })

    await movie.execute(interaction)

    expect(interaction.editReply).toHaveBeenCalledWith(expect.stringContaining('Failed to search for movies'))
  })

  it('autocomplete returns up to 10 choices from search results', async () => {
    mockFetchOk(searchResponse)
    const interaction = makeInteraction({ focused: 'Movie O' })

    await movie.autocomplete!(interaction)

    expect(interaction.respond).toHaveBeenCalledTimes(1)
    const choices = interaction.respond.mock.calls[0][0]
    expect(choices.length).toBe(2)
    expect(choices[0]).toEqual({ name: 'Movie One (2026)', value: '1' })
  })

  it('autocomplete responds with an empty list on error instead of throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
    const interaction = makeInteraction({ focused: 'Movie O' })

    await movie.autocomplete!(interaction)

    expect(interaction.respond).toHaveBeenCalledWith([])
  })

  it('autocomplete responds with an empty list for very short queries', async () => {
    const interaction = makeInteraction({ focused: 'M' })

    await movie.autocomplete!(interaction)

    expect(interaction.respond).toHaveBeenCalledWith([])
  })
})
