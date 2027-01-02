import type { Metadata } from 'next'
import BrandLogo from '@/app/components/BrandLogo'
import MarketingHeader from '@/app/components/landing/MarketingHeader'
import SiteFooter from '@/app/components/landing/SiteFooter'
import styles from '@/app/components/landing/landing.module.css'
import TMDbAttribution from '@/components/TMDbAttribution'

export const metadata: Metadata = {
  title: 'About',
  description: 'What Fantasy Reel is, how a season works, and credit for the movie data behind it.',
  alternates: { canonical: '/about' },
}

/**
 * The web counterpart of the iOS About screen (`AboutView.swift`); keep their
 * copy in step. TMDB's API terms ask for its logo and notice in an About or
 * Credits section, and this is the only place the website shows them.
 */
export default function AboutPage(): React.ReactElement {
  return (
    <div className={`flex min-h-screen flex-col bg-background ${styles.page}`}>
      <MarketingHeader />
      <main id="main-content" tabIndex={-1} className="flex-1">
        <div className="mx-auto max-w-2xl px-4 py-10 sm:px-6 lg:py-16">
          <header className="mb-8 flex items-center gap-4">
            <span aria-hidden="true" className="inline-flex">
              <BrandLogo markOnly className="h-auto w-14 shrink-0" />
            </span>
            <h1 className="type-page text-foreground">About Fantasy Reel</h1>
          </header>

          <div className="type-body space-y-4 text-foreground">
            <p>
              Fantasy Reel is a fantasy league for movies. Each season you and your friends draft upcoming
              releases, then earn points from their Rotten Tomatoes critic scores once they open.
            </p>
            <p>
              Between releases, bid on movies nobody drafted, trade with other teams, and counterpick an
              opponent’s movie you expect to flop. The team with the highest-scoring roster when the season
              ends wins.
            </p>
          </div>

          <section className="mt-12" aria-labelledby="history">
            <h2 id="history" className="type-section mb-4 text-foreground">
              History
            </h2>
            <p className="type-body text-foreground">
              I play in a Fantasy Critic league — fantasy football, but for video games. We kept asking why a
              movie version didn’t exist, and trash-talking about who would dominate it. So I built one. Our
              league has run on Fantasy Reel for about a year.
            </p>
          </section>

          <section className="mt-12" aria-labelledby="acknowledgements">
            <h2 id="acknowledgements" className="type-section mb-4 text-foreground">
              Acknowledgements
            </h2>
            <div className="space-y-4">
              <TMDbAttribution variant="credit" className="card p-5" />
              <p className="card type-meta p-5 text-foreground-secondary">
                Fantasy Reel is not affiliated with or endorsed by Rotten Tomatoes or Fandango. Rotten Tomatoes
                and Tomatometer are trademarks of their respective owners.
              </p>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
