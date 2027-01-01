import { Bot } from 'lucide-react'

/**
 * Marks a team on auto-draft, or a pick the bot made. It never says how the
 * bot picks: that is the player's own business.
 *
 * @design-system League
 */
export default function AutoTag({ label = 'Auto-drafted' }: { label?: string }): React.ReactElement {
  return (
    <span className="type-meta inline-flex shrink-0 items-center gap-1 rounded-full bg-gold-muted px-2 py-0.5 text-gold">
      <Bot className="h-3 w-3" aria-hidden="true" />
      <span aria-hidden="true">Auto</span>
      <span className="sr-only">{label}</span>
    </span>
  )
}
