'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bot } from 'lucide-react'
import { isDraftOpen, useAutoDraft } from '@/hooks/useAutoDraft'
import { AUTO_DRAFT_COLUMNS, describeAutoDraft } from '@/utils/autoDraft'
import { createClient } from '@/utils/supabase/client'
import { getParticipantDisplayName } from '@/utils/league'
import type { AutoDraftSwitch, League, ParticipantWithProfile } from '@/types'
import PlayerAutoDraftSwitch from '../../components/PlayerAutoDraftSwitch'
import { SectionHeader } from './shared'

interface Props {
  league: League
  participants: ParticipantWithProfile[]
  currentUserId: string
}

/** The commissioner's auto-draft switches. Absent when the league does not have auto-draft, or the draft is over. */
export default function AutoDraftSection({ league, participants, currentUserId }: Props): React.ReactElement | null {
  const open = isDraftOpen(league.status)
  const { settings } = useAutoDraft(league.id, open, league.status)
  const available = settings !== null
  const supabase = useMemo(() => createClient(), [])
  const [switches, setSwitches] = useState<AutoDraftSwitch[] | null>(null)

  const loadSwitches = useCallback(async (): Promise<void> => {
    const { data } = await supabase.from('team_auto_draft').select(AUTO_DRAFT_COLUMNS).eq('league_id', league.id)
    if (data) setSwitches(data)
  }, [supabase, league.id])

  useEffect(() => {
    if (available) void loadSwitches()
  }, [available, loadSwitches])

  if (!open || !available || !switches) return null

  return (
    <section className="card p-6" data-testid="auto-draft-section">
      <SectionHeader
        icon={Bot}
        title="Auto-draft"
        headingId="auto_draft_heading"
        description="For players who can't make the draft. Their picks are made as soon as their turn comes up."
      />
      <ul role="list" aria-labelledby="auto_draft_heading" className="space-y-2">
        {participants.map((participant) => {
          const team = participant.teams
          if (!team) return null
          const row = switches.find((item) => item.team_id === team.id)
          const name = getParticipantDisplayName(participant)
          const isSelf = participant.user_id === currentUserId
          return (
            <li key={participant.id} className="flex items-center gap-4 rounded-lg border border-border bg-surface p-3">
              <div className="min-w-0 flex-1">
                <p className="type-label text-foreground break-words">{name}{isSelf && ' (you)'}</p>
                <p className="type-meta text-foreground-secondary break-words">
                  {team.name}. {describeAutoDraft(row, participants, currentUserId) ?? 'Picks for themselves'}
                </p>
              </div>
              <PlayerAutoDraftSwitch
                league={league}
                teamId={team.id}
                playerName={name}
                isSelf={isSelf}
                enabled={row?.enabled ?? false}
                onChanged={loadSwitches}
              />
            </li>
          )
        })}
      </ul>
      <p className="type-body-sm mt-4 text-foreground-secondary">
        Players are told when you turn it on, and can turn it off at any time. Everyone starts on Wishlist and can
        switch their own. You won&rsquo;t see how they pick, or what&rsquo;s on their wishlist.
      </p>
    </section>
  )
}
