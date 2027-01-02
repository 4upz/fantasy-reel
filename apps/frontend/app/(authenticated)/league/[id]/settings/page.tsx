import type { Metadata } from 'next'
import { createClient } from '@/utils/supabase/server'
import { getCachedLeague, getCachedUser } from '@/utils/supabase/cached'
import { redirect, notFound } from 'next/navigation'
import SettingsClient from './SettingsClient'
import { fetchSeriesSeasons } from '@/utils/seasonQueries'
import { seasonAfter } from '@/utils/seasons'
import type { League, ParticipantWithProfile } from '@/types'

export const metadata: Metadata = { title: 'League settings' }

interface PageProps {
  params: Promise<{ id: string }>
}

export default async function LeagueSettingsPage({ params }: PageProps) {
  const { id } = await params
  const supabase = await createClient()

  const [{ data: { user } }, { data: league, error: leagueError }] = await Promise.all([
    getCachedUser(),
    getCachedLeague(id),
  ])
  if (!user) {
    redirect('/login')
  }

  if (leagueError || !league) {
    notFound()
  }

  // Only owner can access settings
  if (league.owner_id !== user.id) {
    redirect(`/league/${id}`)
  }

  // Fetch participants with their teams and profiles
  const { data: participants } = await supabase
    .from('league_participants')
    .select(`*, teams (*), profiles (*)`)
    .eq('league_id', id)
    .eq('status', 'active')
    .order('draft_order', { ascending: true })

  const seasons = league.status === 'completed' ? await fetchSeriesSeasons(supabase, league.series_id) : []

  return (
    <div className="min-h-[calc(100vh-4rem)] px-4 py-8 sm:py-12">
      <div className="max-w-2xl mx-auto">
        <SettingsClient
          league={league as League}
          participants={(participants || []) as ParticipantWithProfile[]}
          currentUserId={user.id}
          nextSeason={seasonAfter(seasons, league.season_year)}
        />
      </div>
    </div>
  )
}
