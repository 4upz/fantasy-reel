'use client'

import { useId } from 'react'
import Modal from '@/app/components/Modal'
import type { AutoDraftPick } from '@/types'
import AutoDraftPickRow from './AutoDraftPickRow'
import { ButtonSpinner } from './Icons'

interface Props {
  /** Null when players are turning on their own. */
  playerName: string | null
  /** What it will pick, when known. Never passed for someone else's team. */
  nextPick?: AutoDraftPick
  onConfirm: () => void
  onCancel: () => void
  loading: boolean
  error: string | null
}

/** Asked only when turning auto-draft on would make a pick straight away. @design-system Modals */
export default function ConfirmAutoDraftModal({ playerName, nextPick, onConfirm, onCancel, loading, error }: Props): React.ReactElement {
  const titleId = useId()
  const bodyId = useId()

  return (
    <Modal onClose={onCancel} preventClose={loading} labelledBy={titleId} describedBy={bodyId}>
      <div className="glass card w-full max-w-md p-6 animate-slide-up motion-reduce:animate-none">
        <h2 id={titleId} className="type-panel text-foreground">
          {playerName ? `Auto-draft for ${playerName}?` : 'Turn on auto-draft now?'}
        </h2>
        <div id={bodyId} className="mt-2 space-y-3 text-foreground-secondary">
          <p>
            {playerName
              ? "It's their turn, so this makes their pick right away. Picks can't be undone."
              : "It's your turn, so this makes your pick right away. Picks can't be undone."}
          </p>
          {playerName && <p className="type-body-sm">They&rsquo;ll be told you turned this on, and can turn it off at any time.</p>}
        </div>
        {nextPick && (
          <div className="mt-4">
            <AutoDraftPickRow pick={nextPick} />
          </div>
        )}
        {error && <p role="alert" className="type-body-sm mt-4 text-error">{error}</p>}
        <div className="mt-6 flex justify-end gap-3">
          <button type="button" onClick={onCancel} disabled={loading} className="btn btn-ghost" data-dialog-initial-focus>
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={loading} className="btn btn-primary">
            {loading ? <><ButtonSpinner /> Turning on...</> : playerName ? 'Turn on' : 'Turn on and pick'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
