'use client'

import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { AutoDraftSwitch, League, ParticipantWithProfile } from '@/types'
import { describeAutoDraft } from '@/utils/autoDraft'
import { getParticipantDisplayName } from '@/utils/league'
import AutoTag from './AutoTag'
import ChampionCrown from './ChampionCrown'
import PlayerAutoDraftSwitch from './PlayerAutoDraftSwitch'

interface Props {
  participants: ParticipantWithProfile[]
  ownerId: string
  /** Last season's winners, crowned beside their names. */
  reigningChampions?: { seasonYear: number; userIds: string[] } | null
  autoDraft?: AutoDraftSwitch[]
  /** Given to the commissioner of a league with auto-draft: adds a switch for every other player. */
  autoDraftControls?: {
    league: Pick<League, 'id' | 'status'>
    currentUserId: string
    onChanged: () => Promise<unknown>
  }
}

/** @design-system League */
export default function ParticipantsList({
  participants,
  ownerId,
  reigningChampions = null,
  autoDraft = [],
  autoDraftControls,
}: Props): React.ReactElement {
  const [toggled, setToggled] = useState<boolean | null>(null)
  // Starts closed, except for the commissioner who has switches in here.
  const isExpanded = toggled ?? Boolean(autoDraftControls)
  const panelId = useId()

  return (
    <div className="card p-6">
      <h2 className="type-section text-foreground">
        <button
          onClick={() => setToggled(!isExpanded)}
          aria-expanded={isExpanded}
          aria-controls={panelId}
          className="flex w-full cursor-pointer items-center justify-between text-left"
        >
          Participants ({participants.length})
          <ChevronDown
            className={`h-5 w-5 text-foreground-muted transition-transform duration-300 ${isExpanded ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </button>
      </h2>
      {/* inert while collapsed: the height animation keeps the rows in the
          DOM, and they must not be read or focused behind a closed toggle. */}
      <div
        id={panelId}
        inert={!isExpanded}
        className={`overflow-hidden transition-all duration-300 ease-in-out ${
          isExpanded ? 'max-h-[6000px] opacity-100 mt-4' : 'max-h-0 opacity-0'
        }`}
      >
        {autoDraftControls && (
          <p className="type-body-sm mb-3 text-foreground-secondary">
            You&rsquo;re the commissioner, so you can turn auto-draft on or off for anyone.
          </p>
        )}
        {participants.length === 0 ? (
          <p className="text-foreground-secondary">No participants yet</p>
        ) : (
          <ul className="space-y-3" role="list">
            {participants.map((participant) => {
              const autoRow = autoDraft.find((row) => row.team_id === participant.teams?.id)
              const canSwitch = autoDraftControls && participant.teams && participant.user_id !== autoDraftControls.currentUserId
              return (
              <li
                key={participant.id}
                className="flex items-center gap-3 p-3 bg-elevated rounded-lg border border-border"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 type-row-title text-foreground">
                    <span className="truncate">{participant.teams?.name || 'No Team'}</span>
                    {reigningChampions?.userIds.includes(participant.user_id) && (
                      <ChampionCrown seasonYear={reigningChampions.seasonYear} />
                    )}
                  </p>
                  {participant.profiles?.display_name && (
                    <p className="type-meta text-foreground-secondary">{participant.profiles.display_name}</p>
                  )}
                  <p className="type-body-sm text-foreground-secondary">
                    Draft Order: {participant.draft_order}
                    {/* The role badge below already says so. */}
                    {participant.user_id === ownerId && (
                      <span className="ml-2 text-gold font-medium" aria-hidden="true">(Owner)</span>
                    )}
                  </p>
                  {autoRow?.enabled && !canSwitch && <p className="mt-1"><AutoTag label="Auto-draft is on" /></p>}
                  {autoRow?.enabled && canSwitch && (
                    <p className="type-meta text-foreground-secondary">
                      {describeAutoDraft(autoRow, participants, autoDraftControls.currentUserId)}
                    </p>
                  )}
                </div>
                {canSwitch && participant.teams ? (
                  <PlayerAutoDraftSwitch
                    league={autoDraftControls.league}
                    teamId={participant.teams.id}
                    playerName={getParticipantDisplayName(participant)}
                    enabled={autoRow?.enabled ?? false}
                    onChanged={autoDraftControls.onChanged}
                  />
                ) : null}
                {!canSwitch && <span
                  className={`badge ${
                    participant.role === 'owner' ? 'bg-gold-muted text-gold' : 'bg-elevated text-foreground-secondary'
                  }`}
                >
                  {participant.role}
                </span>}
              </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}
