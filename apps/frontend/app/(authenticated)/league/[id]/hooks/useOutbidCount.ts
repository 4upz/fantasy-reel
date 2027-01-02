'use client'

import { useCallback, useEffect, useMemo } from 'react'
import useSWR from 'swr'
import { createClient } from '@/utils/supabase/client'

/**
 * How many of the team's pickup and counterpick bids are currently outbid, kept
 * live for the league navigation's badge. `teamId` is null when the season has
 * no bidding to watch.
 */
export function useOutbidCount(teamId: string | null): number {
  const supabase = useMemo(() => createClient(), [])

  const fetchCount = useCallback(async () => {
    const results = await Promise.all(
      (['pickup_bids', 'counterpick_bids'] as const).map((table) =>
        supabase
          .from(table)
          .select('id', { count: 'exact', head: true })
          .eq('team_id', teamId!)
          .eq('status', 'outbid')
      )
    )
    const failure = results.find((result) => result.error)
    if (failure?.error) throw failure.error
    return results.reduce((total, result) => total + (result.count ?? 0), 0)
  }, [supabase, teamId])

  const { data, mutate } = useSWR(teamId ? ['outbid-count', teamId] : null, fetchCount, {
    dedupingInterval: 2_000,
    revalidateOnFocus: true,
  })

  useEffect(() => {
    if (!teamId) return
    const refresh = () => { void mutate() }
    // A topic per mount: a remount would otherwise race the old channel's cleanup.
    const channel = supabase.channel(`outbid-${teamId}-${crypto.randomUUID()}`)
    for (const table of ['pickup_bids', 'counterpick_bids']) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: `team_id=eq.${teamId}` }, refresh)
    }
    channel.subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [supabase, teamId, mutate])

  return data ?? 0
}
