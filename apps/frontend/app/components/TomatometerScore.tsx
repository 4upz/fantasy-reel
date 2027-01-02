'use client'

import { useId } from 'react'

/**
 * The Tomatometer is the only critic score that affects fantasy points, so it is
 * shown as a single readout rather than one badge among several.
 *
 * The tomato mark doubles as the gauge - it fills to the Tomatometer, so a solid
 * tomato is a movie carrying the team and a hollow one is a movie dragging it
 * down. That keeps the "how good" reading in a mark the card already carries
 * instead of adding a separate bar next to the score.
 *
 * Colour encodes the fantasy consequence, not the RT brand: 60% is both RT's
 * Fresh line and the scoring baseline (points = RT - 60), so gold means the
 * movie is earning points and crimson means it is losing them.
 *
 * Only the 90% Club gets a badge. It is the one tier that is an award, so it
 * earns laurels and a sheen; Fresh and Rotten are already carried by the colour
 * of the score and the sign of the points, and badging them would make the
 * accolade just another label. Where the surface is too narrow for the laurels,
 * the sheen moves onto the score pill so the award is not lost entirely.
 * Tiers match the curve documented on the help page.
 */

interface Props {
  /** The Tomatometer, 0-100. Null when the movie has no RT score yet. */
  score: number | null
  size?: 'sm' | 'md' | 'lg'
  /** Show the 90% Club laurels. Drop them where the surface is too narrow; the
   *  score pill then shimmers instead so the tier still reads as an award. */
  showAccolade?: boolean
  className?: string
}

/** Points are RT - 60, so 60 is where a movie starts earning instead of losing. */
const BREAK_EVEN = 60

const SCORE_STYLES = {
  club: 'bg-gold/15 border-gold/40 text-gold',
  fresh: 'bg-gold/10 border-gold/25 text-gold',
  rotten: 'bg-crimson/15 border-crimson/40 text-crimson-text',
  pending: 'bg-elevated border-border text-foreground-secondary',
} as const

const ACCOLADE_STYLE =
  'bg-gradient-to-b from-gold/10 to-gold/5 border-gold/50 text-gold shadow-[0_0_10px_rgba(201,162,39,0.15)]'

const SIZE_STYLES = {
  sm: {
    pill: 'gap-1 px-1.5 py-0.5 text-xs',
    mark: 'w-3.5 h-3.5',
    badge: 'px-1.5 py-0.5',
    laurel: 'w-2.5 h-3',
    gap: 'gap-1.5',
  },
  md: {
    pill: 'gap-1.5 px-2.5 py-1 text-sm',
    mark: 'w-4 h-4',
    badge: 'px-2 py-0.5',
    laurel: 'w-3 h-3.5',
    gap: 'gap-2',
  },
  lg: {
    pill: 'gap-2 px-3 py-1.5 text-base',
    mark: 'w-6 h-6',
    badge: 'px-2.5 py-1',
    laurel: 'w-4 h-[18px]',
    gap: 'gap-2',
  },
} as const

function getTier(score: number) {
  if (score >= 90) return { key: 'club' as const, label: '90% Club' }
  if (score >= BREAK_EVEN) return { key: 'fresh' as const, label: 'Fresh' }
  return { key: 'rotten' as const, label: 'Rotten' }
}

/**
 * One half of a festival laurel. Kept to three chunky leaves - at badge size
 * anything finer collapses into a squiggle. Mirrored for the other side.
 */
function LaurelSprig({ className, flip = false }: { className?: string; flip?: boolean }) {
  return (
    <svg
      viewBox="0 0 12 16"
      className={className}
      aria-hidden="true"
      style={flip ? { transform: 'scaleX(-1)' } : undefined}
    >
      <path
        d="M9.4 15C5.4 13.1 3.4 9.2 4.6 2.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity="0.85"
      />
      <g fill="currentColor">
        <ellipse cx="6.7" cy="12.3" rx="3" ry="1.5" transform="rotate(30 6.7 12.3)" />
        <ellipse cx="4.7" cy="8.4" rx="3.1" ry="1.5" transform="rotate(2 4.7 8.4)" />
        <ellipse cx="4.9" cy="4.6" rx="2.8" ry="1.4" transform="rotate(-22 4.9 4.6)" />
      </g>
    </svg>
  )
}

// Body of the tomato in viewBox units, used to map a score onto the fill line.
const BODY_TOP = 6.4
const BODY_BOTTOM = 18.2

/**
 * A tomato whose body fills from the bottom to `fill` percent. Passing null
 * leaves the body hollow, for a movie with no Tomatometer yet.
 */
export function TomatoMark({ fill, className }: { fill: number | null; className?: string }) {
  // useId can emit colons, which browsers reject inside url(#...) references.
  const clipId = `tomato-${useId().replace(/:/g, '')}`
  const fraction = Math.min(Math.max(fill ?? 0, 0), 100) / 100
  const fillTop = BODY_BOTTOM - (BODY_BOTTOM - BODY_TOP) * fraction

  return (
    <svg viewBox="0 0 20 20" className={className} aria-hidden="true">
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y={fillTop} width="20" height={BODY_BOTTOM - fillTop} />
        </clipPath>
      </defs>
      {/* Stem and leaves stay solid so the mark still reads as a tomato when empty */}
      <g fill="currentColor" opacity="0.55">
        <rect x="9.4" y="3.4" width="1.2" height="2.8" rx="0.6" />
        <path d="M9.9 6.4C8.9 5.2 7.6 4.5 6.1 4.4c.2 1.4 1 2.5 2.2 3.2.5-.5 1-.9 1.6-1.2Zm.2 0c1-1.2 2.3-1.9 3.8-2-.2 1.4-1 2.5-2.2 3.2-.5-.5-1-.9-1.6-1.2Z" />
      </g>
      <ellipse
        cx="10"
        cy="12.3"
        rx="6.6"
        ry="5.9"
        fill="currentColor"
        opacity="0.18"
      />
      {fill != null && (
        <ellipse cx="10" cy="12.3" rx="6.6" ry="5.9" fill="currentColor" clipPath={`url(#${clipId})`} />
      )}
      <ellipse
        cx="10"
        cy="12.3"
        rx="6.6"
        ry="5.9"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.1"
        opacity="0.7"
      />
    </svg>
  )
}

/** @design-system Foundation */
export default function TomatometerScore({
  score,
  size = 'md',
  showAccolade = true,
  className = '',
}: Props) {
  const sizing = SIZE_STYLES[size]

  if (score == null) {
    return (
      <span
        className={`inline-flex items-center rounded-lg border font-semibold ${SCORE_STYLES.pending} ${sizing.pill} ${className}`}
      >
        <TomatoMark fill={null} className={sizing.mark} />
        <span className="sr-only">Critic score </span>
        Pending
      </span>
    )
  }

  const rounded = Math.round(score)
  const tier = getTier(rounded)
  const isAccolade = tier.key === 'club'
  // Where the laurel badge does not fit, the score itself carries the sheen so
  // the 90% Club still reads as an award rather than just another gold pill.
  const shineOnPill = isAccolade && !showAccolade

  // A generic span can't carry an aria-label, so screen readers get the score
  // and its tier as text; the visual pill and laurels (whose Fresh/Rotten
  // meaning is colour) are hidden from them.
  return (
    <span className={`inline-flex flex-wrap items-center ${sizing.gap} ${className}`}>
      <span className="sr-only">Critic score {rounded}%, {tier.label}</span>
      <span
        aria-hidden="true"
        className={`type-numeric inline-flex items-center rounded-lg border font-bold ${SCORE_STYLES[tier.key]} ${sizing.pill} ${
          shineOnPill ? 'accolade-shine' : ''
        }`}
      >
        <TomatoMark fill={rounded} className={sizing.mark} />
        {rounded}%
      </span>

      {isAccolade && showAccolade && (
        <span
          aria-hidden="true"
          className={`type-meta accolade-shine inline-flex items-center gap-1 whitespace-nowrap rounded-md border ${ACCOLADE_STYLE} ${sizing.badge}`}
        >
          <LaurelSprig className={sizing.laurel} />
          {tier.label}
          <LaurelSprig className={sizing.laurel} flip />
        </span>
      )}
    </span>
  )
}
