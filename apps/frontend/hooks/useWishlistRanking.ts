'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { createClient } from '@/utils/supabase/client'
import { callEdgeFunction } from '@/utils/supabase/functions'

/** Whether to offer ranking at all: null while unknown, false when no league of theirs has auto-draft. */
export function useRankingAvailable(): boolean | null {
  const [available, setAvailable] = useState<boolean | null>(null)
  useEffect(() => {
    let cancelled = false
    void callEdgeFunction<{ available: boolean }>('get-auto-draft', { body: {} }).then(({ data }) => {
      if (!cancelled) setAvailable(data?.available ?? false)
    })
    return () => { cancelled = true }
  }, [])
  return available
}

export interface AfterSeason {
  seasonYear: number
  tmdbIds: Set<number>
}

/** Wishlist movies that open too late for the season being drafted, so auto-draft passes them over. Null until known. */
export function useAfterSeason(movieCount: number): AfterSeason | null {
  const [afterSeason, setAfterSeason] = useState<AfterSeason | null>(null)
  useEffect(() => {
    let cancelled = false
    void callEdgeFunction<{ season_year: number | null; after_season: number[] }>('get-auto-draft', { body: { ranking: true } })
      .then(({ data }) => {
        if (cancelled || !data?.season_year) return
        setAfterSeason({ seasonYear: data.season_year, tmdbIds: new Set(data.after_season) })
      })
    return () => { cancelled = true }
  }, [movieCount])
  return afterSeason
}

/**
 * The viewer's wishlist order, as TMDb ids, most wanted first. Changes show at
 * once and save behind: one save runs at a time and the newest order wins. A
 * failed save puts back what the server last accepted.
 */
export function useWishlistRanking(userId: string) {
  const supabase = useMemo(() => createClient(), [])
  const [ranking, setRanking] = useState<number[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const saved = useRef<number[]>([])
  const queued = useRef<number[] | null>(null)
  const saving = useRef(false)

  const load = useCallback(async (): Promise<void> => {
    const { data, error } = await supabase.from('wishlist_ranks').select('tmdb_id').eq('user_id', userId).order('position')
    setLoadFailed(Boolean(error))
    if (error) return
    saved.current = data.map((row: { tmdb_id: number }) => row.tmdb_id)
    setRanking(saved.current)
  }, [supabase, userId])

  useEffect(() => { void load() }, [load])

  const save = useCallback(async (next: number[]): Promise<void> => {
    setRanking(next)
    queued.current = next
    if (saving.current) return
    saving.current = true
    while (queued.current) {
      const order: number[] = queued.current
      queued.current = null
      const { error } = await supabase.rpc('set_wishlist_ranking', { p_tmdb_ids: order })
      if (!error) {
        saved.current = order
      } else if (!queued.current) {
        // Nothing newer is waiting to replace it.
        setRanking(saved.current)
        toast.error('Your ranking could not be saved. Please try again.')
      }
    }
    saving.current = false
  }, [supabase])

  return { ranking, loadFailed, reload: load, save }
}
