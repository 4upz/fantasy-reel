'use client'

import { useCallback, useId } from 'react'
import Link from 'next/link'
import { toast } from 'sonner'
import Switch from '@/app/components/Switch'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { saveAutoDraft, type useAutoDraftSwitch } from '@/hooks/useAutoDraft'
import type { AutoDraftMode, AutoDraftSettings, League } from '@/types'
import AutoDraftPickRow from './AutoDraftPickRow'
import ConfirmAutoDraftModal from './ConfirmAutoDraftModal'
import { cn } from './utils'

const MODES: Record<AutoDraftMode, { name: string; description: string }> = {
  wishlist: { name: 'Wishlist', description: 'Your ranking first, then the most popular.' },
  projected: { name: 'Projected', description: 'The highest projected points left.' },
  popular: { name: 'Popular', description: 'The most popular movies left.' },
}

/** Where "Change how it picks" sends focus. */
export const AUTO_DRAFT_MODES_ID = 'auto-draft-modes'

interface Props {
  league: Pick<League, 'id' | 'status'>
  settings: AutoDraftSettings
  /** The live switch, which can be newer than `settings`. */
  enabled: boolean
  control: ReturnType<typeof useAutoDraftSwitch>
  onModeSaved: () => Promise<unknown>
}

/** A player's own auto-draft: the switch, how it picks, and what it would take next. @design-system League */
export default function AutoDraftCard({ league, settings, enabled, control, onModeSaved }: Props): React.ReactElement {
  const headingId = useId()
  const counterpicking = league.status === 'counterpicking'

  const changeMode = useCallback(async (mode: AutoDraftMode): Promise<void> => {
    await saveAutoDraft(league.id, settings.team_id, { mode })
    await onModeSaved()
  }, [league.id, settings.team_id, onModeSaved])
  const { execute: saveMode, isLoading: savingMode } = useAsyncAction(changeMode)

  return (
    <section className="card p-5" aria-labelledby={headingId} data-testid="auto-draft-card">
      <div className="flex items-center justify-between gap-4">
        <h2 id={headingId} className="type-panel text-foreground">Auto-draft</h2>
        <Switch checked={enabled} onChange={control.set} disabled={control.isLoading} label="Auto-draft my picks" />
      </div>

      {counterpicking ? (
        <p className="type-body-sm mt-3 text-foreground-secondary">
          Counterpicks the movie projected to score lowest, or the least popular one.
        </p>
      ) : (
        <>
          <div
            id={AUTO_DRAFT_MODES_ID}
            role="group"
            aria-label="How to pick"
            tabIndex={-1}
            className="mt-4 flex gap-1 rounded-lg bg-elevated p-1"
          >
            {settings.modes.map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={settings.mode === mode}
                disabled={savingMode}
                onClick={() => {
                  if (mode === settings.mode) return
                  void saveMode(mode).catch((error: Error) => toast.error(error.message))
                }}
                className={cn(
                  'type-control min-h-11 min-w-0 flex-1 cursor-pointer rounded-md px-1.5 transition-colors',
                  settings.mode === mode
                    ? 'bg-gold text-foreground-inverse'
                    : 'text-foreground-secondary hover:text-foreground',
                )}
              >
                {MODES[mode].name}
              </button>
            ))}
          </div>
          <p className="type-body-sm mt-2.5 text-foreground-secondary">{MODES[settings.mode].description}</p>
        </>
      )}

      {/* While it is off on a phone, the board matters more than the preview. */}
      <div className={cn('mt-4', !enabled && 'hidden lg:block')}>
        <div className="flex items-center justify-between gap-3">
          <h3 className="type-label text-foreground">Would pick next</h3>
          {!counterpicking && settings.mode === 'wishlist' && (
            <Link href="/wishlist?view=ranking" className="type-control inline-flex min-h-11 items-center text-gold hover:text-gold-hover">
              Edit ranking
            </Link>
          )}
        </div>
        {settings.next_picks === null ? (
          <p className="type-body-sm mt-2 text-foreground-secondary">
            The next picks could not be loaded. Auto-draft keeps trying when it&rsquo;s your turn.
          </p>
        ) : settings.next_picks.length === 0 ? (
          <p className="type-body-sm mt-2 text-foreground-secondary">
            {counterpicking ? 'Nothing left to counterpick yet.' : 'No movies left to draft this season.'}
          </p>
        ) : (
          <ol role="list" className="mt-2 space-y-2" data-testid="auto-draft-next">
            {settings.next_picks.map((pick, index, picks) => (
              <li key={pick.tmdb_id}>
                <AutoDraftPickRow
                  pick={pick}
                  place={picks.slice(0, index).filter((earlier) => earlier.reason.type === pick.reason.type).length}
                  projected={settings.mode === 'projected'}
                />
              </li>
            ))}
          </ol>
        )}
      </div>

      {control.confirming && (
        <ConfirmAutoDraftModal
          playerName={null}
          nextPick={settings.next_picks?.[0]}
          onConfirm={control.confirm}
          onCancel={control.cancel}
          loading={control.isLoading}
          error={control.error}
        />
      )}
    </section>
  )
}
