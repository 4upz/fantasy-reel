'use client'

interface Props {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  /** The switch's name, when no visible label names it alone (e.g. one per row). */
  label?: string
  /** Id of the visible text that names it. */
  labelledBy?: string
  describedBy?: string
  id?: string
}

/** An on/off setting that takes effect at once. @design-system Forms */
export default function Switch({ checked, onChange, disabled, label, labelledBy, describedBy, id }: Props): React.ReactElement {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-7 w-12 shrink-0 cursor-pointer rounded-full border transition-colors disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold ${
        checked ? 'border-gold bg-gold' : 'border-foreground-muted bg-background'
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-0.5 top-0.5 h-5.5 w-5.5 rounded-full transition-transform motion-reduce:transition-none ${
          checked ? 'translate-x-5 bg-background' : 'bg-foreground-muted'
        }`}
      />
    </button>
  )
}
