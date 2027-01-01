import { getCachedUser } from '@/utils/supabase/cached'
import { redirect } from 'next/navigation'
import WishlistClient from './WishlistClient'

export const metadata = {
  title: 'Wishlist',
}

interface Props {
  searchParams: Promise<{ view?: string | string[] }>
}

export default async function WishlistPage({ searchParams }: Props) {
  const {
    data: { user },
  } = await getCachedUser()
  if (!user) redirect('/login')

  const { view } = await searchParams
  return <WishlistClient userId={user.id} initialView={view === 'ranking' ? 'ranking' : 'my'} />
}
