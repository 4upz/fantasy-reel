import { ExternalLink } from 'lucide-react'
import type { TMDbMovieDetails } from '@/types'
import { rottenTomatoesLink } from '@/utils/movies'

interface MovieExternalLinksProps {
  title: string
  /** Null when the lookup failed; Rotten Tomatoes search needs only the title. */
  details: TMDbMovieDetails | null
  /** Type role, spacing and alignment for the hosting panel. */
  className?: string
}

/**
 * Where to read more about a movie. Render it once details have settled, so
 * the Rotten Tomatoes link never changes from a search to the page mid-read.
 */
export default function MovieExternalLinks({ title, details, className = '' }: MovieExternalLinksProps) {
  const links = [rottenTomatoesLink(title, details?.rotten_tomatoes_url)]
  if (details?.imdb_id) {
    links.push({ label: 'View on IMDb', href: `https://www.imdb.com/title/${details.imdb_id}` })
  }

  return (
    <div className={`flex flex-wrap ${className}`} data-testid="movie-external-links">
      {links.map(({ label, href }) => (
        <a
          key={label}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-gold transition-colors hover:text-gold-hover"
        >
          {label}
          <span className="sr-only"> (opens in a new tab)</span>
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </a>
      ))}
    </div>
  )
}
