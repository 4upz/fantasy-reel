import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { ArrowRight, Download, Mail } from 'lucide-react'
import MarketingHeader from '@/app/components/landing/MarketingHeader'
import SiteFooter from '@/app/components/landing/SiteFooter'
import styles from '@/app/components/landing/landing.module.css'
import TMDbAttribution from '@/components/TMDbAttribution'
import { SITE_URL } from '@/utils/siteUrl'

export const metadata: Metadata = {
  title: 'Press kit',
  description:
    'Facts, descriptions, screenshots and logos for writing about Fantasy Reel, the free fantasy movie league, or running a league for your community.',
  alternates: { canonical: '/press' },
}

const PRESS_EMAIL = 'support@fantasyreel.com'
const LEAGUE_REQUEST_HREF = `mailto:${PRESS_EMAIL}?subject=${encodeURIComponent('A Fantasy Reel league for my community')}`

const TEXT_LINK_CLASS = 'text-gold underline underline-offset-4 transition-colors hover:text-gold-hover'

const FACTS: { label: string; value: React.ReactNode }[] = [
  { label: 'Developer', value: 'Arik Smith (solo)' },
  { label: 'Platforms', value: 'Web, iOS (TestFlight), Discord bot' },
  { label: 'Price', value: 'Free. No ads, no subscription, no in-app purchases.' },
  { label: 'Website', value: <a href={SITE_URL} className={TEXT_LINK_CLASS}>fantasyreel.com</a> },
  {
    label: 'Press contact',
    value: <a href={`mailto:${PRESS_EMAIL}`} className={`${TEXT_LINK_CLASS} break-words`}>{PRESS_EMAIL}</a>,
  },
]

const FEATURES: { name: string; description: string }[] = [
  { name: 'Live draft board', description: 'Everyone sees each pick as it happens.' },
  { name: 'Critic-score points', description: 'Movies above the baseline score of 60 earn points. Movies below it lose them.' },
  { name: 'Bids', description: 'Spend a play-money Fantasy Budget on movies nobody drafted.' },
  { name: 'Trades and drops', description: 'Swap movies with other teams, and drop eligible ones to make room.' },
  { name: 'Counterpicks', description: 'Bet against an opponent’s movie. If it loses points, you gain them.' },
  { name: 'Discord bot', description: 'Picks, bids, trades, and standings post to your league’s channel.' },
]

interface Screenshot {
  file: string
  caption: string
  alt: string
  width: number
  height: number
}

const WEB_SCREENSHOTS: Screenshot[] = [
  {
    file: 'web-draft.png',
    caption: 'Draft room, web',
    alt: 'The web draft board in round 4, showing whose turn it is and the order of the next picks.',
    width: 1616,
    height: 912,
  },
  {
    file: 'web-roster.jpg',
    caption: 'Roster, web',
    alt: 'A team’s roster on the web: four drafted movies with their critic scores and fantasy points.',
    width: 2272,
    height: 1376,
  },
]

const IOS_SCREENSHOTS: Screenshot[] = [
  { file: 'ios-draft.png', caption: 'Draft, iOS', alt: 'The iOS draft screen telling the player they are on the clock.', width: 600, height: 1304 },
  { file: 'ios-bids.png', caption: 'Bids, iOS', alt: 'The iOS bids screen with the remaining budget and active bids.', width: 600, height: 1304 },
  { file: 'ios-trades.png', caption: 'Trades, iOS', alt: 'The iOS trades screen with an offer waiting for an answer.', width: 600, height: 1304 },
  { file: 'ios-standings.png', caption: 'Standings, iOS', alt: 'The iOS standings screen ranking four teams by points.', width: 600, height: 1304 },
]

/** Swatches are fixed colors, not theme tokens: each logo only reads on its own background. */
const LOGOS: { file: string; caption: string; swatch: string; width: number; height: number }[] = [
  { file: 'app-charcoal-1024.png', caption: 'App icon', swatch: '#1c1c1c', width: 96, height: 96 },
  { file: 'logo-dark.svg', caption: 'Logo for dark backgrounds', swatch: '#0f0f0f', width: 176, height: 37 },
  { file: 'logo-light.svg', caption: 'Logo for light backgrounds', swatch: '#ffffff', width: 176, height: 37 },
]

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <section className="mt-12" aria-labelledby={id}>
      <h2 id={id} className="type-section mb-4 text-foreground">{title}</h2>
      {children}
    </section>
  )
}

/** The file type comes from the extension, so the link can't mislabel what it downloads. */
function AssetCaption({ href, caption }: { href: string; caption: string }): React.ReactElement {
  return (
    <figcaption className="mt-2">
      <span className="type-label block text-foreground">{caption}</span>
      <a href={href} download className={`type-label inline-flex min-h-11 items-center gap-1.5 ${TEXT_LINK_CLASS}`}>
        <Download size={14} aria-hidden="true" />
        Download {href.split('.').pop()?.toUpperCase()}
        <span className="sr-only">: {caption}</span>
      </a>
    </figcaption>
  )
}

function ScreenshotFigure({ shot, sizes }: { shot: Screenshot; sizes: string }): React.ReactElement {
  const src = `/press/${shot.file}`
  return (
    <figure>
      <Image
        src={src}
        alt={shot.alt}
        width={shot.width}
        height={shot.height}
        sizes={sizes}
        className="h-auto w-full rounded-lg border border-border"
      />
      <AssetCaption href={src} caption={shot.caption} />
    </figure>
  )
}

export default function PressPage(): React.ReactElement {
  return (
    <div className={`flex min-h-screen flex-col bg-background ${styles.page}`}>
      <MarketingHeader />
      <main id="main-content" tabIndex={-1} className="flex-1">
        <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6 lg:py-16">
          <header>
            <h1 className="type-page text-foreground">Fantasy Reel press kit</h1>
            <p className="type-lead mt-4 text-foreground-secondary">
              Fantasy Reel is a free fantasy league where friends draft upcoming movies and critic scores become
              fantasy points.
            </p>
          </header>

          <section className="card mt-8 border-gold p-5 sm:p-6" aria-labelledby="your-league">
            <h2 id="your-league" className="type-section text-balance text-foreground">
              Start a league in minutes at{' '}
              <a href={SITE_URL} className={TEXT_LINK_CLASS}>fantasyreel.com</a>.
            </h2>
            <p className="type-body mt-3 text-foreground-secondary">
              Running one for your show or community? Email me a little about your group, and I’ll help you set it up.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/signup" className="btn btn-primary" data-testid="press-start-league">
                Start a league <ArrowRight size={16} className="ml-2" aria-hidden="true" />
              </Link>
              <a href={LEAGUE_REQUEST_HREF} className="btn btn-secondary" data-testid="press-league-cta">
                <Mail size={16} className="mr-2" aria-hidden="true" />
                Email us
              </a>
            </div>
            <p className="type-body-sm mt-3 break-words text-foreground-secondary">{PRESS_EMAIL}</p>
          </section>

          <Section id="fact-sheet" title="Fact sheet">
            <dl className="divide-y divide-border border-y border-border">
              {FACTS.map(({ label, value }) => (
                <div key={label} className="grid gap-1 py-3 sm:grid-cols-[10rem_1fr] sm:gap-4">
                  <dt className="type-label text-foreground-secondary">{label}</dt>
                  <dd className="type-body min-w-0 text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          </Section>

          <Section id="short-description" title="Short description">
            <p className="type-body text-foreground">
              Fantasy Reel is a free fantasy league for movies. Friends draft the upcoming movies they think will be
              good, not the ones that will make the most money, and critic scores become fantasy points. Bids, trades,
              and counterpicks keep the season moving on the web, iOS, and Discord.
            </p>
          </Section>

          <Section id="full-description" title="Full description">
            <div className="type-body space-y-4 text-foreground">
              <p>
                Fantasy Reel is a fantasy league for movies. Each annual season opens with a draft, where friends take
                turns picking upcoming releases. The goal is to draft the movies you think will be good, not the ones
                that will make money. Each movie earns or loses points based on its critic score, and box office never
                counts.
              </p>
              <p>
                Every team also gets a Fantasy Budget, which is play money for bidding on movies nobody drafted. Teams
                can trade with each other, drop eligible movies to make room, and counterpick an opponent’s movie they
                expect to flop. A counterpick flips that movie’s points, so their bad reviews are your good news. When
                the season ends, the team with the most points wins.
              </p>
              <p>
                Leagues play on the web or in the iOS app, which is in TestFlight now and coming to the App Store soon.
                A Discord bot posts picks, bids, trades, and standings to the league’s channel, where the trash talk
                already happens. Fantasy Reel is free, with no ads, no subscription, and no in-app purchases.
              </p>
            </div>
          </Section>

          <Section id="history" title="History">
            <p className="type-body text-foreground">
              Arik Smith plays in a league on Fantasy Critic, the fantasy league for video games. The group kept asking
              why a movie version didn’t exist, and trash-talking about who would dominate it. So Arik built one. The
              league has run on Fantasy Reel for about a year.
            </p>
          </Section>

          <Section id="features" title="Features">
            <ul className="type-body list-disc space-y-2 pl-5 text-foreground-secondary marker:text-gold">
              {FEATURES.map(({ name, description }) => (
                <li key={name}>
                  <strong className="font-semibold text-foreground">{name}:</strong> {description}
                </li>
              ))}
            </ul>
          </Section>

          <Section id="screenshots" title="Screenshots">
            <p className="type-body mb-5 text-foreground-secondary">
              The leagues, teams, and bids shown are examples. Movie posters belong to their respective owners.
            </p>
            <div className="grid gap-5 sm:grid-cols-2">
              {WEB_SCREENSHOTS.map((shot) => (
                <ScreenshotFigure key={shot.file} shot={shot} sizes="(min-width: 640px) 350px, 100vw" />
              ))}
            </div>
            <div className="mt-5 grid grid-cols-2 gap-5 sm:grid-cols-4">
              {IOS_SCREENSHOTS.map((shot) => (
                <ScreenshotFigure key={shot.file} shot={shot} sizes="(min-width: 640px) 170px, 50vw" />
              ))}
            </div>
          </Section>

          <Section id="logos" title="Logo and app icon">
            <p className="type-body mb-5 text-foreground-secondary">
              Use these, and the screenshots above, in coverage of Fantasy Reel. Please don’t recolor or redraw the logo.
            </p>
            <div className="grid gap-5 sm:grid-cols-3">
              {LOGOS.map(({ file, caption, swatch, width, height }) => (
                <figure key={file}>
                  <div
                    className="flex h-36 items-center justify-center rounded-lg border border-border"
                    style={{ backgroundColor: swatch }}
                  >
                    <Image src={`/brand/v1/${file}`} alt="" width={width} height={height} unoptimized={file.endsWith('.svg')} />
                  </div>
                  <AssetCaption href={`/brand/v1/${file}`} caption={caption} />
                </figure>
              ))}
            </div>
          </Section>

          <Section id="credits" title="Credits and trademarks">
            <div className="space-y-4">
              <TMDbAttribution variant="credit" className="card p-5" />
              <p className="card type-meta p-5 text-foreground-secondary">
                Fantasy Reel is not affiliated with or endorsed by Rotten Tomatoes or Fandango. Rotten Tomatoes and
                Tomatometer are trademarks of their respective owners.
              </p>
            </div>
          </Section>
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
