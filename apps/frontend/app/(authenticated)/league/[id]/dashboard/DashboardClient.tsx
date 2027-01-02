'use client'

import { useEffect, useId, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Heart } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import type { DashboardTeam, League, LeagueUpcomingRelease } from '@/types'
import type { Champion } from '@/utils/seasons'
import TeamHeader from '../components/TeamHeader'
import ChampionBanner from '../components/ChampionBanner'
import SeasonWelcomeCard from '../components/SeasonWelcomeCard'
import StartNextSeasonButton from '../components/StartNextSeasonButton'
import MovieGrid from '../components/MovieGrid'
import LeagueReleaseBoard from '../components/LeagueReleaseBoard'
import EditTeamModal from '../components/EditTeamModal'
import { FeatureTour, TourButton } from '@/components/tours'
import { hasCounterpicks, tradesOpen } from '@/utils/league'

interface Props {
  league: League
  userTeam: DashboardTeam | null
  totalTeams: number
  leagueUpcoming: LeagueUpcomingRelease[]
  todayIso: string
  isOwner: boolean
  nextSeason?: { id: string; seasonYear: number }
  /** Every team at rank 1 on a completed season; empty while it is running. */
  champions: Champion[]
  championPoints: number | null
  /** Display names carried into a rollover, for the confirm modal. */
  participantNames: string[]
  /** The season this one follows, if any. */
  previousSeason: { id: string; seasonYear: number } | null
  publicWishlistCount: number
  /** No finished season yet (isFirstSeason), so this page's tour starts by itself. */
  firstSeason: boolean
}

export default function DashboardClient({
  league: initialLeague,
  userTeam,
  totalTeams,
  leagueUpcoming,
  todayIso,
  isOwner,
  nextSeason,
  champions,
  championPoints,
  participantNames,
  previousSeason,
  publicWishlistCount,
  firstSeason,
}: Props): React.ReactElement {
  const router = useRouter()
  const [league, setLeague] = useState(initialLeague)
  const [showEditTeamModal, setShowEditTeamModal] = useState(false)
  const teamHeadingId = useId()

  const supabase = useMemo(() => createClient(), [])

  // Real-time subscription for league updates
  useEffect(() => {
    const channel = supabase
      .channel(`dashboard-${league.id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'leagues',
          filter: `id=eq.${league.id}`,
        },
        (payload) => {
          setLeague(payload.new as League)
          if (payload.new.status === 'completed') router.refresh()
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [league.id, router, supabase])

  if (!userTeam) {
    return (
      <div className="card p-8 text-center">
        <h2 className="type-panel text-foreground mb-2">
          Welcome to {league.name}
        </h2>
        <p className="text-foreground-secondary">
          {league.status === 'setup'
            ? 'Waiting for the draft to begin...'
            : 'Your team will appear here once you join the draft.'}
        </p>
      </div>
    )
  }

  // Cancels the layout's gutter so the Upcoming shelf can scroll to the screen
  // edge. Every section below owns its own 16px padding instead.
  return (
    <div className="-mx-4 pt-1.5 sm:-mx-6 lg:-mx-8">
      <FeatureTour
        id="league-overview"
        ctx={{
          leagueStatus: league.status,
          tradesOpen: tradesOpen(league),
          counterpicksEnabled: hasCounterpicks(league),
          dropLimit: league.drop_limit,
          doublePoints: league.double_points_over_90,
          firstSeason,
        }}
      />
      <FeatureTour
        id="season-results"
        ctx={{ leagueStatus: league.status, isOwner, hasNextSeason: Boolean(nextSeason) }}
      />
      {/* The season's headline, when it has one. Only ever one of the two:
          a league is either finished or freshly rolled over, never both. */}
      {league.status === 'completed' && (
        <div className="mx-4 mb-[18px]" data-tour="season-results">
          <ChampionBanner
            seasonYear={league.season_year}
            champions={champions}
            points={championPoints}
            action={
              isOwner ? (
                <StartNextSeasonButton
                  leagueId={league.id}
                  seasonYear={league.season_year}
                  nextSeason={nextSeason}
                  participantNames={participantNames}
                />
              ) : undefined
            }
          />
        </div>
      )}

      {league.status === 'setup' && previousSeason && (
        <div className="mx-4 mb-[18px]">
          <SeasonWelcomeCard
            leagueId={league.id}
            seasonYear={league.season_year}
            teamName={userTeam.name}
            previousSeason={previousSeason}
            focusAfterDismissId={teamHeadingId}
          />
        </div>
      )}

      <div data-tour="team-summary">
        <TeamHeader
          team={userTeam}
          totalTeams={totalTeams}
          leagueName={league.name}
          headingId={teamHeadingId}
          onEditTeam={league.status === 'completed' ? undefined : () => setShowEditTeamModal(true)}
        />
      </div>
      <div className="flex justify-end px-4">
        <TourButton className="mt-2" />
      </div>
      <MovieGrid movies={userTeam.movies} leagueStatus={league.status} />
      <LeagueReleaseBoard releases={leagueUpcoming} todayIso={todayIso} />

      {publicWishlistCount > 0 && (
        <div className="card mx-4 mt-[18px] flex items-center gap-3 p-4">
          <Heart className="w-5 h-5 text-crimson-text flex-shrink-0" />
          <p className="type-body-sm flex-1 text-foreground-secondary">
            {publicWishlistCount} league-mate{publicWishlistCount !== 1 ? 's have' : ' has'} shared their wishlist{publicWishlistCount !== 1 ? 's' : ''}
          </p>
          <Link href={`/wishlist?view=league&league=${league.id}`} className="type-control text-gold hover:text-gold-hover transition-colors">
            View<span className="sr-only"> shared wishlists</span>
          </Link>
        </div>
      )}

      {showEditTeamModal && (
        <EditTeamModal
          teamId={userTeam.id}
          leagueId={league.id}
          currentName={userTeam.name}
          currentAvatarUrl={userTeam.avatar_url}
          onClose={() => setShowEditTeamModal(false)}
        />
      )}
    </div>
  )
}
