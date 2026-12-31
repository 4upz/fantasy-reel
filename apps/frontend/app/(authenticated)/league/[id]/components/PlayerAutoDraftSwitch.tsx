'use client'

import Switch from '@/app/components/Switch'
import { useAutoDraftSwitch } from '@/hooks/useAutoDraft'
import type { League } from '@/types'
import ConfirmAutoDraftModal from './ConfirmAutoDraftModal'

interface Props {
  league: Pick<League, 'id' | 'status'>
  teamId: string
  playerName: string
  /** The commissioner's own row asks "your turn", not "their turn". */
  isSelf?: boolean
  enabled: boolean
  onChanged: () => Promise<unknown> | void
}

/** The commissioner's switch for one player. */
export default function PlayerAutoDraftSwitch({ league, teamId, playerName, isSelf = false, enabled, onChanged }: Props): React.ReactElement {
  const name = isSelf ? null : playerName
  const control = useAutoDraftSwitch({ league, teamId, playerName: name, onChanged })

  return (
    <>
      <Switch checked={enabled} onChange={control.set} disabled={control.isLoading} label={`Auto-draft for ${playerName}`} />
      {control.confirming && (
        <ConfirmAutoDraftModal
          playerName={name}
          onConfirm={control.confirm}
          onCancel={control.cancel}
          loading={control.isLoading}
          error={control.error}
        />
      )}
    </>
  )
}
