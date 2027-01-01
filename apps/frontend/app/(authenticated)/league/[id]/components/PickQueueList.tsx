import AutoTag from './AutoTag'
import { cn } from './utils'

export interface PickQueueItem {
  key: string
  teamName: string
  playerName: string | null
  round: number
  pickNumber: number
  isCurrentUser: boolean
  isAutoDrafting: boolean
}

interface Props {
  /** The next picks in order; the first is on the clock. */
  items: PickQueueItem[]
  /** Picks after the ones shown. */
  moreCount: number
  tone: 'gold' | 'crimson'
  /** Marks this card for the landing page's camera. */
  previewFocusIndex?: number
  /** A line under the heading. */
  children?: React.ReactNode
}

function cardStyles(isCurrentPick: boolean, isCurrentUser: boolean, tone: Props['tone']): string {
  if (isCurrentPick && isCurrentUser) return 'bg-success-bg border-success animate-glow-pulse'
  if (isCurrentPick) return tone === 'gold' ? 'bg-gold-muted border-gold' : 'bg-crimson/10 border-crimson'
  if (isCurrentUser) return 'bg-success-bg/50 border-success/50'
  return 'bg-elevated border-border'
}

function badgeStyles(isCurrentPick: boolean, isCurrentUser: boolean, tone: Props['tone']): string {
  if (isCurrentPick && isCurrentUser) return 'bg-success text-foreground-inverse'
  if (isCurrentPick) return tone === 'gold' ? 'bg-gold text-foreground-inverse' : 'bg-crimson text-white'
  return 'bg-border text-foreground-secondary'
}

/**
 * Who picks next, in cards of one size whatever the names in them. Sized by its
 * container, not the screen: the landing page shows it inside a scaled camera.
 *
 * @design-system League
 */
export default function PickQueueList({ items, moreCount, tone, previewFocusIndex, children }: Props): React.ReactElement {
  return (
    <div className="@container space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="type-label text-foreground-secondary">Upcoming picks</h3>
        {moreCount > 0 && <p className="type-meta text-foreground-secondary">{moreCount} more after these</p>}
      </div>
      {children}
      <ol className="relative flex gap-2 overflow-x-auto pb-2 scrollbar-none @lg:grid @lg:grid-cols-5 @lg:overflow-visible @lg:pb-0" role="list">
        {items.map((item, index) => {
          const isCurrentPick = index === 0
          return (
            <li
              key={item.key}
              data-preview-focus={index === previewFocusIndex ? 'queue' : undefined}
              className={cn(
                'flex w-36 shrink-0 flex-col rounded-lg border p-2.5 @lg:w-auto @lg:min-w-0',
                cardStyles(isCurrentPick, item.isCurrentUser, tone),
              )}
            >
              <div className="mb-1.5 flex h-6 items-center justify-between gap-1">
                {/* The list itself carries the order. */}
                <span
                  aria-hidden="true"
                  className={cn('type-meta flex h-6 w-6 items-center justify-center rounded-full', badgeStyles(isCurrentPick, item.isCurrentUser, tone))}
                >
                  {index + 1}
                </span>
                {item.isAutoDrafting && <AutoTag label="Auto-draft is on" />}
              </div>
              <p className={cn('type-label truncate', isCurrentPick ? 'text-foreground' : 'text-foreground-secondary')}>
                {isCurrentPick && <span className="sr-only">Picking now: </span>}
                {item.teamName}
              </p>
              {item.isCurrentUser
                ? <p className="type-meta text-success">You</p>
                : <p className="type-meta truncate text-foreground-secondary">{item.playerName}</p>}
              <p className="type-meta mt-auto text-foreground-secondary">
                <span aria-hidden="true">R{item.round} P{item.pickNumber}</span>
                <span className="sr-only">Round {item.round}, pick {item.pickNumber}</span>
              </p>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
