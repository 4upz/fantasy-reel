import { getCachedUser } from '@/utils/supabase/cached'
import { redirect } from 'next/navigation'
import WishlistClient from './WishlistClient'

export const metadata = {
  title: 'Wishlist',
}

interface Props {
  searchParams: Promise<{ view?: string | string[]; league?: string | string[] }>
}

export default async function WishlistPage({ searchParams }: Props) {
  const {
    data: { user },
  } = await getCachedUser()
  if (!user) redirect('/login')

  const { view, league } = await searchParams
  return (
    <WishlistClient
      userId={user.id}
      initialView={view === 'ranking' || view === 'league' ? view : 'my'}
      initialLeagueId={typeof league === 'string' ? league : null}
    />
  )
}
