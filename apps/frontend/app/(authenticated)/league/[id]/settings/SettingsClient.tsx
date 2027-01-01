'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { League, ParticipantWithProfile } from '@/types'
import { getParticipantDisplayName } from '@/utils/league'
import LeagueInfoSection from './components/LeagueInfoSection'
import JoinLinkSection from './components/JoinLinkSection'
import DraftConfigSection from './components/DraftConfigSection'
import DraftOrderSection from './components/DraftOrderSection'
import AutoDraftSection from './components/AutoDraftSection'
import CounterpickConfigSection from './components/CounterpickConfigSection'
import BiddingConfigSection from './components/BiddingConfigSection'
import TradeConfigSection from './components/TradeConfigSection'
import ScoringConfigSection from './components/ScoringConfigSection'
import ParticipantsSection from './components/ParticipantsSection'
import DiscordBotSection from './components/DiscordBotSection'
import DiscordAnnouncementSection from './components/DiscordAnnouncementSection'
import SeasonSection from './components/SeasonSection'
import DangerZoneSection from './components/DangerZoneSection'
import { FeatureTour, TourButton } from '@/components/tours'

interface Props {
  league: League
  participants: ParticipantWithProfile[]
  currentUserId: string
  nextSeasonId?: string
  /** Hasn't played a season yet: the settings tour starts by itself. */
  newPlayer: boolean
}

export default function SettingsClient({
  league: initialLeague,
  participants: initialParticipants,
  currentUserId,
  nextSeasonId,
  newPlayer,
}: Props): React.ReactElement {
  const router = useRouter()
  const [league, setLeague] = useState(initialLeague)
  const [participants, setParticipants] = useState(initialParticipants)

  const isSetup = league.status === 'setup'

  // Names, not ids: the rollover confirm lists who is being carried over, and
  // "Alice Spielberg" is the only version of that a commissioner can check.
  const participantNames = participants.map((p) => getParticipantDisplayName(p, 'Unnamed player'))

  function handleLeagueUpdate(updatedLeague: League): void {
    setLeague(updatedLeague)
  }

  function handleParticipantKicked(participantId: string): void {
    setParticipants((prev) => prev.filter((p) => p.id !== participantId))
  }

  function handleParticipantsReordered(updated: ParticipantWithProfile[]): void {
    setParticipants(updated)
  }

  function handleLeagueDeleted(): void {
    router.push('/dashboard')
  }

  return (
    <div className="animate-fade-in">
      <FeatureTour id="league-settings" ctx={{ leagueStatus: league.status, newPlayer }} />
      {/* Header */}
      <header className="mb-8">
        {/* An h2: the league layout's name is this page's h1. */}
        <h2 className="type-page text-foreground">
          League settings
        </h2>
        <p className="text-foreground-secondary mt-2">
          Manage settings for <span className="text-foreground font-medium">{league.name}</span>
        </p>
        <TourButton id="league-settings" className="mt-3" />
      </header>

      {/* Settings Sections */}
      <div className="space-y-6">
        <LeagueInfoSection
          league={league}
          onUpdate={handleLeagueUpdate}
        />

        <JoinLinkSection
          leagueId={league.id}
          isLocked={!isSetup}
        />

        <DraftConfigSection
          league={league}
          participantCount={participants.length}
          isLocked={!isSetup}
          onUpdate={handleLeagueUpdate}
        />

        <DraftOrderSection
          league={league}
          participants={participants}
          isLocked={!isSetup}
          onReorder={handleParticipantsReordered}
        />

        <AutoDraftSection league={league} participants={participants} currentUserId={currentUserId} />

        {/* Scoring stays open through the draft and locks once it is over. */}
        <ScoringConfigSection
          league={league}
          onUpdate={handleLeagueUpdate}
        />

        <CounterpickConfigSection
          league={league}
          isLocked={!isSetup}
          onUpdate={handleLeagueUpdate}
        />

        <BiddingConfigSection
          league={league}
          isLocked={!isSetup}
          onUpdate={handleLeagueUpdate}
        />

        {/* Trade settings stay editable until completion. */}
        <TradeConfigSection
          league={league}
          onUpdate={handleLeagueUpdate}
        />

        {/* Above the Danger Zone on purpose: ending a season completes a
            record, it does not destroy one. */}
        <SeasonSection
          league={league}
          participantNames={participantNames}
          nextSeasonId={nextSeasonId}
          onUpdate={handleLeagueUpdate}
        />

        <ParticipantsSection
          league={league}
          participants={participants}
          currentUserId={currentUserId}
          isLocked={!isSetup}
          onKick={handleParticipantKicked}
        />

        <DiscordBotSection leagueId={league.id} />

        <DiscordAnnouncementSection leagueId={league.id} />

        <DangerZoneSection
          league={league}
          isLocked={!isSetup}
          onDelete={handleLeagueDeleted}
        />
      </div>
    </div>
  )
}
