import { Bot } from 'lucide-react'

interface Props {
  /** Who turned it on, when known. */
  commissionerName: string | null
  onTurnOff: () => void
  /** Absent once there is nothing left to change, in the counterpick round. */
  onChangeMode?: () => void
  disabled: boolean
}

/** Tells players that the commissioner turned auto-draft on for them, with the way out beside it. @design-system League */
export default function AutoDraftBanner({ commissionerName, onTurnOff, onChangeMode, disabled }: Props): React.ReactElement {
  return (
    <section
      aria-labelledby="auto-draft-banner-title"
      data-testid="auto-draft-banner"
      className="card mb-6 flex flex-col gap-4 border-gold p-4 sm:flex-row sm:items-center"
    >
      <div className="flex flex-1 items-start gap-3">
        <Bot className="mt-0.5 h-5 w-5 shrink-0 text-gold" aria-hidden="true" />
        <div>
          <h2 id="auto-draft-banner-title" className="type-row-title text-foreground">Auto-draft is on for you</h2>
          <p className="type-body-sm mt-1 text-foreground-secondary">
            {commissionerName ? `${commissionerName}, your commissioner, turned it on.` : 'Your commissioner turned it on.'}{' '}
            Your turns are picked for you until you turn it off.
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={onTurnOff} disabled={disabled}>Pick for myself</button>
        {onChangeMode && <button type="button" className="btn btn-ghost" onClick={onChangeMode}>Change how it picks</button>}
      </div>
    </section>
  )
}
