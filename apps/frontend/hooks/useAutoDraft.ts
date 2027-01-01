'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { announce } from '@/utils/announce'
import { createClient } from '@/utils/supabase/client'
import { callEdgeFunction } from '@/utils/supabase/functions'
import type { AutoDraftMode, AutoDraftSettings, League } from '@/types'

/** Auto-draft makes sense until the last counterpick is in. */
export function isDraftOpen(status: League['status']): boolean {
  return status === 'setup' || status === 'drafting' || status === 'counterpicking'
}

/**
 * The viewer's own auto-draft settings and what it would pick next. Null until
 * loaded, and for good when auto-draft is not offered to this league.
 * `refreshKey` changes whenever the next picks could have.
 */
export function useAutoDraft(leagueId: string, enabled: boolean, refreshKey: string) {
  const [settings, setSettings] = useState<AutoDraftSettings | null>(null)
  const latest = useRef(0)

  const reload = useCallback(async (): Promise<void> => {
    const request = ++latest.current
    const { data, error } = await callEdgeFunction<AutoDraftSettings | { available: false }>('get-auto-draft', {
      body: { league_id: leagueId },
    })
    // A slower, older answer must not replace a newer one.
    if (request !== latest.current || error || !data) return
    setSettings(data.available ? data : null)
  }, [leagueId])

  useEffect(() => {
    if (enabled) void reload()
  }, [enabled, reload, refreshKey])

  // The ranking is edited on another page, often in another tab.
  useEffect(() => {
    if (!enabled) return
    const onFocus = () => { void reload() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [enabled, reload])

  return { settings: enabled ? settings : null, reload }
}

export async function saveAutoDraft(
  leagueId: string,
  teamId: string,
  change: { enabled?: boolean; mode?: AutoDraftMode },
): Promise<void> {
  const { error } = await callEdgeFunction('set-auto-draft', { body: { league_id: leagueId, team_id: teamId, ...change } })
  if (error) throw new Error(error)
}

/** Whether this team is on the clock right now, read fresh: a wrong "no" would skip a warning. */
async function isOnTheClock(league: Pick<League, 'id' | 'status'>, teamId: string): Promise<boolean> {
  if (league.status === 'setup') return false
  const turnRpc = league.status === 'counterpicking' ? 'get_next_counterpick_turn' : 'get_next_draft_pick'
  const { data } = await createClient().rpc(turnRpc, { p_league_id: league.id })
  return data?.[0]?.team_id === teamId
}

/**
 * Turns one team's auto-draft on or off. Turning it on while that team is on
 * the clock picks at once and cannot be undone, so it asks first: `confirming`
 * is true while the dialog should be open.
 */
export function useAutoDraftSwitch({ league, teamId, playerName, onChanged }: {
  league: Pick<League, 'id' | 'status'>
  teamId: string
  /** Null for the viewer's own team. */
  playerName: string | null
  onChanged: () => Promise<unknown> | void
}) {
  const [confirming, setConfirming] = useState(false)

  const change = useCallback(async (next: boolean, confirmed: boolean): Promise<void> => {
    if (next && !confirmed && await isOnTheClock(league, teamId)) {
      setConfirming(true)
      return
    }
    await saveAutoDraft(league.id, teamId, { enabled: next })
    await onChanged()
    setConfirming(false)
    announce(`Auto-draft is ${next ? 'on' : 'off'}${playerName ? ` for ${playerName}` : ''}.`)
  }, [league, teamId, playerName, onChanged])
  const { execute, isLoading, error, reset } = useAsyncAction(change)

  return {
    confirming,
    isLoading,
    /** Shown inside the dialog, where a toast would be hidden behind it. */
    error,
    set: (next: boolean) => {
      void execute(next, false).catch((failure: unknown) => {
        toast.error(failure instanceof Error ? failure.message : 'Auto-draft could not be changed. Please try again.')
      })
    },
    confirm: () => { void execute(true, true).catch(() => { /* shown in the dialog */ }) },
    cancel: () => {
      setConfirming(false)
      reset()
    },
  }
}
