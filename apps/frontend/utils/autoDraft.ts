import type { AutoDraftSwitch, ParticipantWithProfile } from '@/types'
import { getParticipantDisplayName } from '@/utils/league'

/** The `team_auto_draft` columns clients may read. `mode` is not one of them, so `*` fails. */
export const AUTO_DRAFT_COLUMNS = 'team_id, enabled, set_by'

/** "Turned on by you" for a team on auto-draft, or null when it is off. */
export function describeAutoDraft(
  row: AutoDraftSwitch | undefined,
  participants: ParticipantWithProfile[],
  currentUserId: string,
): string | null {
  if (!row?.enabled) return null
  if (row.set_by === currentUserId) return 'Turned on by you'
  const setter = participants.find((participant) => participant.user_id === row.set_by)
  return setter ? `Turned on by ${getParticipantDisplayName(setter)}` : 'Auto-draft is on'
}
