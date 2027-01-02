'use client'

import { createContext, useCallback, useContext, useOptimistic, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useOutbidCount } from '../hooks/useOutbidCount'

export interface LeagueNavigateEvent {
  preventDefault: () => void
}

interface NavigationContext {
  pathname: string
  pendingHref: string | null
  /** The player's outbid bids, badged on the Bidding tab. */
  outbidCount: number
  navigate: (href: string, event: LeagueNavigateEvent) => void
}

const Context = createContext<NavigationContext | null>(null)

interface Props {
  /** The player's team while the season can be bid in, else null. */
  biddingTeamId: string | null
  children: React.ReactNode
}

export function LeagueNavigation({ biddingTeamId, children }: Props) {
  const outbidCount = useOutbidCount(biddingTeamId)
  const pathname = usePathname()
  const router = useRouter()
  const [destination, setDestination] = useOptimistic(pathname)
  const [isPending, startTransition] = useTransition()

  const navigate = useCallback((href: string, event: LeagueNavigateEvent) => {
    event.preventDefault()
    startTransition(() => {
      // Link invokes onNavigate inside a transition. Optimistic state still
      // paints immediately, even while the route's server response is pending.
      setDestination(href)
      router.push(href)
    })
  }, [router, setDestination])

  // Next owns completion, redirects, errors and interrupted navigations. Once a
  // loading boundary commits, the URL names the destination. Pending navigation
  // updates the tab indicator, but does not mean the page's data is unavailable.
  const pendingHref = isPending && destination !== pathname ? destination : null

  return (
    <Context.Provider value={{ pathname: pendingHref ?? pathname, pendingHref, outbidCount, navigate }}>
      {children}
    </Context.Provider>
  )
}

export function useLeagueNavigation() {
  const context = useContext(Context)
  if (!context) throw new Error('League navigation must be inside LeagueNavigation')
  return context
}
