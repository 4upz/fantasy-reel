'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createClient } from '@/utils/supabase/client'
import type { Notification } from '@/types'

interface UseNotificationsReturn {
  notifications: Notification[]
  unreadCount: number
  loading: boolean
  error: string | null
  markAsRead: (notificationId: string) => Promise<void>
  markAllAsRead: () => Promise<void>
  refetch: () => Promise<void>
}

/** Applies reads made here to rows that still say unread. */
function withMarks(rows: Notification[], marks: ReadonlyMap<string, string>): Notification[] {
  return rows.map(n => (n.read_at ? n : { ...n, read_at: marks.get(n.id) ?? null }))
}

export function useNotifications(): UseNotificationsReturn {
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Reads made here, kept so a refetch that started before the save can't
  // bring the unread dot back.
  const markedRead = useRef(new Map<string, string>())

  // Memoize to prevent re-renders (rerender-memo optimization)
  const supabase = useMemo(() => createClient(), [])

  const fetchNotifications = useCallback(async () => {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return

    const { data, error: fetchError } = await supabase
      .from('notifications')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(50)

    if (fetchError) {
      setError(fetchError.message)
    } else {
      setNotifications(withMarks(data || [], markedRead.current))
    }
    setLoading(false)
  }, [supabase])

  // Initial fetch
  useEffect(() => {
    fetchNotifications()
  }, [fetchNotifications])

  // Shows the change at once and saves it behind; a failed save puts the
  // unread state back.
  const saveAsRead = useCallback(async (ids: string[]) => {
    const readAt = new Date().toISOString()
    for (const id of ids) markedRead.current.set(id, readAt)
    setNotifications(prev => withMarks(prev, markedRead.current))

    const { error: updateError } = await supabase
      .from('notifications')
      .update({ read_at: readAt })
      .in('id', ids)

    if (updateError) {
      for (const id of ids) markedRead.current.delete(id)
      setNotifications(prev =>
        prev.map(n => (ids.includes(n.id) && n.read_at === readAt ? { ...n, read_at: null } : n))
      )
    }
  }, [supabase])

  const markAsRead = useCallback(
    (notificationId: string) => saveAsRead([notificationId]),
    [saveAsRead]
  )

  const markAllAsRead = useCallback(async () => {
    const unreadIds = notifications.filter(n => !n.read_at).map(n => n.id)
    if (unreadIds.length > 0) await saveAsRead(unreadIds)
  }, [saveAsRead, notifications])

  // Memoize to prevent re-renders (rerender-memo optimization)
  const unreadCount = useMemo(() => notifications.filter(n => !n.read_at).length, [notifications])

  return {
    notifications,
    unreadCount,
    loading,
    error,
    markAsRead,
    markAllAsRead,
    refetch: fetchNotifications,
  }
}
