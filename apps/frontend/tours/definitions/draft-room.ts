import type { LeagueStatus } from '@/types'
import { defineTour } from '../types'

/**
 * The Draft tab while the draft runs. It is the one home of the scoring rule,
 * because this is the first time a player commits to a choice that scores.
 */
export const draftRoomTour = defineTour<{
  leagueStatus: LeagueStatus
  newPlayer: boolean
  draftComplete: boolean
  doublePoints: boolean
}>({
  id: 'draft-room',
  version: 1,
  title: 'The draft',
  description: 'Draft tab during the draft: turns, how movies score, and picking.',
  when: (ctx) => ctx.leagueStatus === 'drafting' && ctx.draftComplete !== true,
  autoStart: (ctx) => ctx.newPlayer === true,
  essential: true,
  steps: [
    {
      anchor: 'draft-turn',
      title: 'Whose turn it is',
      body: 'Teams pick one at a time, and the order reverses each round. There’s no timer. This lights up when it’s your turn.',
    },
    {
      title: 'How movies score',
      body: (ctx) => [
        'A movie scores its Rotten Tomatoes critic score minus 60, counted from release day: 84% earns 24 points and 60% earns nothing. A flop costs you points, but never more than 20.',
        ...(ctx.doublePoints ? ['Your league doubles points above 90%, so a 96% movie earns 42 points instead of 36.'] : []),
      ],
    },
    {
      anchor: 'movie-picker',
      title: 'Pick a movie',
      body: 'Browse and search any time; you can pick only on your turn. Only upcoming movies with a release date can be drafted, and once a team takes one, it’s gone. The Wishlist tab shows the movies you saved.',
    },
  ],
})
