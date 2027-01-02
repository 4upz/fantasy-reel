/**
 * TMDb Attribution Component
 *
 * Required attribution for using the TMDb API.
 * Displays the official TMDb logo with required disclaimer text.
 *
 * @see https://www.themoviedb.org/about/logos-attribution
 * @see https://developer.themoviedb.org/docs/faq#what-are-the-attribution-requirements
 *
 * Deliberately NOT tagged `@design-system`: its entire visual is a logo served
 * from the app's public/ dir, which cannot ship in a component bundle, so its
 * preview card would be a broken image in every design built from it.
 */

import Image from 'next/image'

interface Props {
  /** `credit` is the left-aligned About page acknowledgement, naming what TMDB supplies. */
  variant?: 'footer' | 'powered-by' | 'credit'
  className?: string
}

const LOGO_ASPECT_RATIO = 273.42 / 35.52

function TMDbLogo({ size = 'medium' }: { size?: 'medium' | 'large' }) {
  const height = size === 'large' ? 28 : 20
  const width = Math.round(height * LOGO_ASPECT_RATIO)

  return (
    <Image
      src="/images/tmdb-logo.svg"
      alt="TMDB"
      width={width}
      height={height}
      unoptimized
      aria-hidden="true"
    />
  )
}

/** A duplicate of the text link in the notice, kept out of the tab order and screen-reader output. */
function LogoLink({ size }: { size: 'medium' | 'large' }) {
  return (
    <a
      href="https://www.themoviedb.org"
      target="_blank"
      rel="noopener noreferrer"
      className="flex-shrink-0 transition-opacity hover:opacity-80"
      tabIndex={-1}
      aria-hidden="true"
    >
      <TMDbLogo size={size} />
    </a>
  )
}

function Notice({ className = '' }: { className?: string }) {
  return (
    <p className={`type-meta text-foreground-secondary ${className}`}>
      This product uses the{' '}
      <a
        href="https://www.themoviedb.org"
        target="_blank"
        rel="noopener noreferrer"
        className="text-info underline underline-offset-2 hover:text-gold transition-colors"
      >
        TMDb
        <span className="sr-only"> (opens in a new tab)</span>
      </a>{' '}
      API but is not endorsed or certified by TMDb.
    </p>
  )
}

export default function TMDbAttribution({
  variant = 'footer',
  className = '',
}: Props): React.ReactElement {
  if (variant === 'credit') {
    return (
      <div className={`flex flex-col items-start gap-3 ${className}`}>
        <LogoLink size="medium" />
        <p className="type-body text-foreground">
          Movie titles, release dates, posters and credits come from The Movie Database (TMDB).
        </p>
        <Notice />
      </div>
    )
  }

  if (variant === 'powered-by') {
    return (
      <div className={`flex flex-col items-center gap-3 ${className}`}>
        <span className="type-meta text-foreground-secondary">
          Powered by
        </span>
        <LogoLink size="large" />
        <Notice className="max-w-xs text-center" />
      </div>
    )
  }

  return (
    <div className={`flex items-center gap-4 ${className}`}>
      <LogoLink size="medium" />
      <Notice />
    </div>
  )
}
