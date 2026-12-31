import { describe, it, expect, vi, beforeEach } from 'vitest'
import { edgeFunctionBodies, makeInteraction, makeProjection, mockSupabase, stubEdgeFunctions } from '../_test/helpers.js'

vi.mock('../supabase.js', () => ({ getSupabase: vi.fn() }))

import { roster } from './roster.js'
import { clearFunctionCaches } from '../utils/functions-client.js'

const linkedChannel = {
  data: { league_id: 'league-1', leagues: { name: 'Blockbusters', status: 'active' } },
}

const teamRow = { data: [{ id: 'team-1', name: 'Team One' }] }

function interactionForTeam(team = 'Team One') {
  return makeInteraction({ stringOptions: { team } })
}

describe('/roster', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
    clearFunctionCaches()
  })

  it('replies with a friendly message when the channel is not linked', async () => {
    mockSupabase({ tables: { discord_channels: { data: null } } })
    const interaction = interactionForTeam()

    await roster.execute(interaction)

    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.stringContaining('not linked to a league')
    )
  })

  it('replies when the team is not in this league', async () => {
    mockSupabase({ tables: { discord_channels: linkedChannel, teams: { data: [] } } })
    const interaction = interactionForTeam('Ghost Team')

    await roster.execute(interaction)

    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.stringContaining('"Ghost Team" not found')
    )
  })

  it('adds projected scores (Beta) to movies still waiting on a score', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        teams: teamRow,
        team_holdings: {
          data: [
            { movie_id: 'movie-1', tmdb_id: 11, title: 'Scored Movie', release_date: '2026-09-01', fantasy_points: 20 },
            { movie_id: 'movie-2', tmdb_id: 22, title: 'Upcoming Movie', release_date: '2099-03-01', fantasy_points: null },
          ],
        },
        reviews: { data: [] },
      },
    })
    const fetchMock = stubEdgeFunctions({
      'get-movie-projections': { enabled: true, model_version: 3, projections: { 22: makeProjection(22) } },
    })
    const interaction = interactionForTeam()

    await roster.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toContain('**Upcoming Movie** -- Unreleased · Proj. 66–79%')
    expect(embed.description).toContain('**Scored Movie** -- 20 pts\n')
    expect(embed.footer.text).toContain('never count toward your total')
    expect(edgeFunctionBodies(fetchMock, 'get-movie-projections')).toEqual([{ league_id: 'league-1', tmdb_ids: [22] }])
  })

  it('reads exactly as before for a league outside the projections Beta', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        teams: teamRow,
        team_holdings: {
          data: [{ movie_id: 'movie-2', tmdb_id: 22, title: 'Upcoming Movie', release_date: '2099-03-01', fantasy_points: null }],
        },
        reviews: { data: [] },
      },
    })
    stubEdgeFunctions({ 'get-movie-projections': { enabled: false } })
    const interaction = interactionForTeam()

    await roster.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).not.toContain('Proj.')
    expect(embed.footer.text).toBe('1 movies -- Blockbusters')
  })

  it('lists both drafted movies and pickups', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        teams: teamRow,
        team_holdings: {
          data: [
            { movie_id: 'movie-1', title: 'Drafted Movie', release_date: '2026-09-01', fantasy_points: 20 },
            { movie_id: 'movie-2', title: 'Picked Up Movie', release_date: '2026-10-01', fantasy_points: 5 },
          ],
        },
      },
    })
    const interaction = interactionForTeam()

    await roster.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toContain('Drafted Movie')
    expect(embed.description).toContain('Picked Up Movie')
    expect(embed.footer.text).toContain('2 movies')
  })

  it('marks a pre-release score as not counted yet', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        teams: teamRow,
        team_holdings: {
          data: [
            { movie_id: 'movie-1', title: 'Released Movie', release_date: '2020-06-01', fantasy_points: 20 },
            { movie_id: 'movie-2', title: 'Festival Darling', release_date: '2099-06-01', fantasy_points: 24 },
          ],
        },
      },
    })
    const interaction = interactionForTeam()

    await roster.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toContain('**Released Movie** -- 20 pts\n')
    expect(embed.description).toContain('**Festival Darling** -- 24 pts at release')
  })

  it('shows critic scores alongside short rosters', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        teams: teamRow,
        team_holdings: {
          data: [{ movie_id: 'movie-1', title: 'Drafted Movie', release_date: '2026-09-01', fantasy_points: 20 }],
        },
        reviews: {
          data: [
            { movie_id: 'movie-1', source: 'rotten_tomatoes', score: 88 },
            { movie_id: 'movie-1', source: 'imdb', score: null },
          ],
        },
      },
    })
    const interaction = interactionForTeam()

    await roster.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toContain('rotten_tomatoes: 88')
    expect(embed.description).not.toContain('imdb')
  })

  it('reads holdings from the team_holdings view, never the base tables', async () => {
    const client = mockSupabase({
      tables: { discord_channels: linkedChannel, teams: teamRow, team_holdings: { data: [] } },
    })
    const interaction = interactionForTeam()

    await roster.execute(interaction)

    // The view already excludes dropped rows, so there is no dropped_at filter
    // to forget -- but only as long as nobody reintroduces a base-table read.
    expect(client.from).toHaveBeenCalledWith('team_holdings')
    expect(client.from).not.toHaveBeenCalledWith('draft_picks')
    expect(client.from).not.toHaveBeenCalledWith('pickups')
  })

  it('shows an empty roster message when the team holds nothing', async () => {
    mockSupabase({
      tables: { discord_channels: linkedChannel, teams: teamRow, team_holdings: { data: [] } },
    })
    const interaction = interactionForTeam()

    await roster.execute(interaction)

    const embed = interaction.editReply.mock.calls[0][0].embeds[0].data
    expect(embed.description).toBe('No movies yet.')
  })

  it('replies with a friendly error when the holdings query fails', async () => {
    mockSupabase({
      tables: {
        discord_channels: linkedChannel,
        teams: teamRow,
        team_holdings: { data: null, error: { message: 'db down' } },
      },
    })
    const interaction = interactionForTeam()

    await roster.execute(interaction)

    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.stringContaining('Failed to load roster')
    )
  })
})
