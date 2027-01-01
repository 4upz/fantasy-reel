import type { Metadata } from 'next'
import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import JoinLeagueClient from './JoinLeagueClient'

export const metadata: Metadata = { title: 'Join a league' }

interface PageProps {
  searchParams: Promise<{ token?: string; code?: string }>
}

export default async function JoinPage({ searchParams }: PageProps) {
  const { token, code } = await searchParams
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    // The middleware already sent signed-out visitors to login with their invite
    redirect('/login')
  }

  const displayName = user.user_metadata?.display_name || user.email || 'User'
  return <JoinLeagueClient token={token} code={code} userDisplayName={displayName} />
}
