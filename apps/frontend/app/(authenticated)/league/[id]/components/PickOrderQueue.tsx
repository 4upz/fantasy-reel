import PickQueueList from './PickQueueList'
import type { ParticipantWithProfile, Team, Profile } from '@/types'

export type PickQueueParticipant = Pick<ParticipantWithProfile, 'user_id' | 'draft_order'> & {
  teams: (Pick<Team, 'name'> & { id?: string }) | null
  profiles: Pick<Profile, 'display_name'> | null
}

interface Props {
  participants: readonly PickQueueParticipant[]
  currentPickIndex: number
  currentUserId: string
  rounds: number
  /** Teams with auto-draft on. */
  autoTeamIds?: ReadonlySet<string>
}

interface QueueItem {
  participant: PickQueueParticipant
  round: number
  pickNumber: number
  isCurrentUser: boolean
}

function calculatePickOrder(
  participants: readonly PickQueueParticipant[],
  currentPickIndex: number,
  rounds: number,
  currentUserId: string
): QueueItem[] {
  const queue: QueueItem[] = []
  const totalParticipants = participants.length
  const totalPicks = totalParticipants * rounds

  // Calculate the whole remaining order so a user's turn can be found beyond
  // the five visible queue cards.
  for (let i = 0; currentPickIndex + i < totalPicks; i++) {
    const pickIndex = currentPickIndex + i
    const round = Math.floor(pickIndex / totalParticipants) + 1
    const pickInRound = (pickIndex % totalParticipants) + 1

    // Snake draft: reverse on even rounds
    const draftOrder = round % 2 === 0
      ? totalParticipants - pickInRound + 1
      : pickInRound

    const participant = participants.find((p) => p.draft_order === draftOrder)
    if (participant) {
      queue.push({
        participant,
        round,
        pickNumber: pickInRound,
        isCurrentUser: participant.user_id === currentUserId,
      })
    }
  }

  return queue
}

/** @design-system League */
export default function PickOrderQueue({
  participants,
  currentPickIndex,
  currentUserId,
  rounds,
  autoTeamIds,
}: Props) {
  const totalPicks = participants.length * rounds
  const remaining = calculatePickOrder(participants, currentPickIndex, rounds, currentUserId)
  const queue = remaining.slice(0, 5)
  const nextUserPickIndex = remaining.findIndex((item) => item.isCurrentUser)

  if (queue.length === 0) {
    return null
  }

  return (
    <div data-testid="pick-order-queue">
      <PickQueueList
        tone="gold"
        previewFocusIndex={nextUserPickIndex}
        moreCount={totalPicks - currentPickIndex - queue.length}
        items={queue.map(({ participant, round, pickNumber, isCurrentUser }) => ({
          key: `${round}-${pickNumber}`,
          teamName: participant.teams?.name || 'Unknown',
          playerName: participant.profiles?.display_name ?? null,
          round,
          pickNumber,
          isCurrentUser,
          isAutoDrafting: Boolean(participant.teams?.id && autoTeamIds?.has(participant.teams.id)),
        }))}
      >
        {nextUserPickIndex >= 0 && <p className="type-body-sm text-foreground-secondary" data-testid="picks-until-your-turn">
          {nextUserPickIndex === 0 ? 'Your turn now' : `Your turn is in ${nextUserPickIndex} pick${nextUserPickIndex === 1 ? '' : 's'}`}
        </p>}
      </PickQueueList>
    </div>
  )
}
