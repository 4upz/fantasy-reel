import {
  Trophy,
  Users,
  GalleryVerticalEnd,
  CircleDollarSign,
  Handshake,
  Star,
  ArrowRight,
  Film,
  TrendingUp,
  TrendingDown,
  ChevronRight,
} from 'lucide-react'
import { Fragment } from 'react'
import Link from 'next/link'
import DiscordIcon from './icons/DiscordIcon'
import DiscordBotGuide from './DiscordBotGuide'
import RottenTomatoesNotice from './RottenTomatoesNotice'
import { DISCORD_GUIDE_ID } from '@/utils/discordBot'

function Section({
  id,
  icon,
  title,
  children,
}: {
  id: string
  icon: React.ReactNode
  title: string
  children: React.ReactNode
}) {
  return (
    <section id={id} className="scroll-mt-8">
      <div className="flex items-center gap-3 mb-6">
        <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-gold-muted text-gold">
          {icon}
        </div>
        <h2 className="type-section text-foreground">{title}</h2>
      </div>
      <div className="space-y-4 text-foreground-secondary">{children}</div>
    </section>
  )
}

/** "A → B → C", read as "A, then B, then C" rather than "A right arrow B". */
function Sequence({ steps }: { steps: string[] }) {
  return steps.map((step, index) => (
    <Fragment key={step}>
      {index > 0 && (
        <>
          <span aria-hidden="true"> → </span>
          <span className="sr-only">, then </span>
        </>
      )}
      {step}
    </Fragment>
  ))
}

function ScoreExample({
  title,
  avgScore,
  bonuses,
  total,
  isPositive,
}: {
  title: string
  avgScore: string
  bonuses: string[]
  total: string
  isPositive: boolean
}) {
  return (
    <div className={`card p-4 border-l-4 ${isPositive ? 'border-l-success' : 'border-l-crimson'}`}>
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="font-semibold text-foreground">{title}</span>
        <span className={`type-number whitespace-nowrap text-right ${isPositive ? 'text-success' : 'text-crimson-text'}`}>
          {total}
        </span>
      </div>
      <div className="type-body-sm space-y-1">
        <div className="text-foreground-secondary">{avgScore}</div>
        {bonuses.map((bonus, i) => (
          <div key={i} className="text-foreground-secondary">{bonus}</div>
        ))}
      </div>
    </div>
  )
}

export default function HowToPlayContent({ publicView = false }: { publicView?: boolean }): React.ReactElement {
  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-4xl mx-auto px-4 py-8 lg:py-12">
        {/* Header */}
        <div className="text-center mb-12">
          <h1 className="type-page text-foreground mb-4">
            How to play Fantasy Reel
          </h1>
          <p className="type-lead text-foreground-secondary max-w-2xl mx-auto">
            Draft upcoming movies, compete with friends, and earn points based on real critic reviews.
            The manager with the highest-scoring roster wins!
          </p>
        </div>

        {/* Quick Navigation */}
        <nav className="card p-6 mb-12" aria-labelledby="how-to-play-jump-to">
          <h2 id="how-to-play-jump-to" className="type-row-title text-foreground-secondary mb-4">
            Jump to section
          </h2>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            {[
              { href: '#overview', label: 'Overview', icon: <Film className="w-4 h-4" /> },
              { href: '#leagues', label: 'Leagues', icon: <Users className="w-4 h-4" /> },
              { href: '#drafting', label: 'Drafting', icon: <GalleryVerticalEnd className="w-4 h-4" /> },
              { href: '#scoring', label: 'Scoring', icon: <Trophy className="w-4 h-4" /> },
              { href: '#pickups', label: 'Pickups & drops', icon: <CircleDollarSign className="w-4 h-4" /> },
              { href: '#trading', label: 'Trading', icon: <Handshake className="w-4 h-4" /> },
              { href: `#${DISCORD_GUIDE_ID}`, label: 'Discord bot', icon: <DiscordIcon className="w-4 h-4" /> },
            ].map(item => (
              <a
                key={item.href}
                href={item.href}
                className="flex items-center gap-2 p-3 rounded-lg bg-surface hover:bg-surface-hover border border-border hover:border-gold/50 transition-all group"
              >
                <span className="text-gold">{item.icon}</span>
                <span className="text-foreground group-hover:text-gold transition-colors">
                  {item.label}
                </span>
                <ChevronRight className="w-4 h-4 text-foreground-muted ml-auto opacity-0 group-hover:opacity-100 transition-opacity" />
              </a>
            ))}
          </div>
        </nav>

        {/* Content Sections */}
        <div className="space-y-16">
          {/* Overview */}
          <Section id="overview" icon={<Film className="w-5 h-5" />} title="What is Fantasy Reel?">
            <p className="type-lead">
              Fantasy Reel works just like fantasy sports, but for films! Instead of drafting athletes,
              you draft upcoming movies. When those movies release and get reviewed by critics, you earn
              fantasy points based on their scores.
            </p>
            <div className="card p-6 bg-surface-hover">
              <h3 className="type-label text-foreground mb-3">The basic flow</h3>
              <ol className="space-y-3">
                <li className="flex items-start gap-3">
                  <span className="type-number flex items-center justify-center w-6 h-6 rounded-full bg-gold text-foreground-inverse flex-shrink-0">
                    1
                  </span>
                  <span>Join or create a league with friends</span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="type-number flex items-center justify-center w-6 h-6 rounded-full bg-gold text-foreground-inverse flex-shrink-0">
                    2
                  </span>
                  <span>Draft movies you think will be critically acclaimed</span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="type-number flex items-center justify-center w-6 h-6 rounded-full bg-gold text-foreground-inverse flex-shrink-0">
                    3
                  </span>
                  <span>Wait for your movies to release and get reviewed</span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="type-number flex items-center justify-center w-6 h-6 rounded-full bg-gold text-foreground-inverse flex-shrink-0">
                    4
                  </span>
                  <span>Earn fantasy points based on their critic scores</span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="type-number flex items-center justify-center w-6 h-6 rounded-full bg-gold text-foreground-inverse flex-shrink-0">
                    5
                  </span>
                  <span>The manager with the most points at the end wins!</span>
                </li>
              </ol>
            </div>
          </Section>

          {/* Leagues */}
          <Section id="leagues" icon={<Users className="w-5 h-5" />} title="Leagues">
            <p>
              A league is a group of managers (players) competing against each other over a movie season.
              Each league has its own draft, roster settings, and standings.
            </p>

            <div className="grid md:grid-cols-2 gap-4">
              <div className="card p-5">
                <h3 className="type-label text-foreground mb-2">Creating a league</h3>
                <ul className="type-body-sm space-y-2">
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span>Set a name and configure draft settings</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span>Choose number of rounds (how many movies each team drafts)</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span>Set a fantasy budget for pickups (optional)</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span>Invite friends via email or share an invite link</span>
                  </li>
                </ul>
              </div>

              <div className="card p-5">
                <h3 className="type-label text-foreground mb-2">Joining a league</h3>
                <ul className="type-body-sm space-y-2">
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span>Accept an email invitation</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span>Or use a shared invite link</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span>Create your team name</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span>Wait for the league owner to start the draft</span>
                  </li>
                </ul>
              </div>
            </div>

            <div className="alert alert-info">
              <p>
                <strong>League Status:</strong> Leagues progress through stages:{' '}
                <Sequence steps={['Setup', 'Drafting', 'Active', 'Completed']} />.
                Different features are available at each stage.
              </p>
            </div>
          </Section>

          {/* Drafting */}
          <Section id="drafting" icon={<GalleryVerticalEnd className="w-5 h-5" />} title="Drafting">
            <p>
              The draft is where you build your roster by selecting movies before they release.
              Each movie can only be drafted by one team in the league.
            </p>

            <div className="card p-5 mb-4">
              <h3 className="type-label text-foreground mb-3">Snake draft format</h3>
              <p className="type-body-sm mb-3">
                Most leagues use a &quot;snake&quot; draft, where the pick order reverses each round:
              </p>
              <div className="type-body-sm bg-elevated rounded-lg p-4">
                <div className="text-foreground-secondary mb-1">
                  Round 1: <Sequence steps={['Team A', 'Team B', 'Team C', 'Team D']} />
                </div>
                <div className="text-foreground-secondary mb-1">
                  Round 2: <Sequence steps={['Team D', 'Team C', 'Team B', 'Team A']} />
                </div>
                <div className="text-foreground-secondary">
                  Round 3: <Sequence steps={['Team A', 'Team B', 'Team C', 'Team D']} />
                </div>
              </div>
              <p className="type-body-sm text-foreground-secondary mt-3">
                This ensures fairness - the team that picks last in round 1 picks first in round 2.
              </p>
            </div>

            <div className="card p-5">
              <h3 className="type-label text-foreground mb-3">Draft strategy tips</h3>
              <ul className="type-body-sm space-y-2">
                <li className="flex items-start gap-2">
                  <Star className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>
                    <strong>Research directors and studios:</strong> Films from acclaimed directors or studios
                    with strong track records tend to review better.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Star className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>
                    <strong>Consider release timing:</strong> Movies releasing during awards season (Oct-Dec)
                    often aim for critical acclaim.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Star className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>
                    <strong>Balance risk:</strong> Big blockbusters might be safer picks, but indie films
                    can be sleeper hits with high scores.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Star className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>
                    <strong>Watch for delays:</strong> Movies can be delayed or moved - check release dates carefully.
                  </span>
                </li>
              </ul>
            </div>

            <div className="card p-5 border-gold/30">
              <h3 className="type-label text-foreground mb-3">Counterpick rounds (optional)</h3>
              <p className="type-body-sm">
                Some leagues enable counterpick rounds after the main draft. A counterpick is a bet against an
                opponent&apos;s movie: you score its points in reverse, so if it flops you gain what it loses -
                and if it&apos;s a hit, you lose what it earns.
              </p>
            </div>
          </Section>

          {/* Scoring */}
          <Section id="scoring" icon={<Trophy className="w-5 h-5" />} title="Scoring system">
            <p>
              Fantasy points come from a single number: the movie&apos;s <strong>Rotten Tomatoes critic score</strong>.
              The baseline is <strong>60%</strong> - RT&apos;s own &ldquo;Fresh&rdquo; line. Fresh movies earn
              points, rotten movies cost you points, and each league chooses whether points above 90% count double.
            </p>

            <div className="card p-6 mb-6">
              <h3 className="type-label text-foreground mb-4">How points are calculated</h3>

              <div className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className="flex items-center justify-center w-8 h-8 rounded-full bg-success-bg text-success">
                    <TrendingUp className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-semibold text-foreground">60%+ - Fresh</div>
                    <div className="type-body-sm">+1 point for each point above 60, all the way to 100%</div>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="flex items-center justify-center w-8 h-8 rounded-full bg-gold-muted text-gold">
                    <Star className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-semibold text-foreground">Above 90% - Double points (league option)</div>
                    <div className="type-body-sm">
                      Leagues that turn on double points pay 2 points for each point above 90 instead of 1.
                      The commissioner sets it for each season, and it locks once the draft is over.
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className="flex items-center justify-center w-8 h-8 rounded-full bg-error-bg text-error">
                    <TrendingDown className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-semibold text-foreground">Below 60% - Rotten</div>
                    <div className="type-body-sm">
                      -1 point for each point below 60. Below 50%, the losses taper off - each 10
                      points deeper costs half as much - bottoming out near -20 points.
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <h3 className="type-label text-foreground mb-4">Example scores</h3>
            <div className="grid md:grid-cols-2 gap-4">
              <ScoreExample
                title="The 90% Club"
                avgScore="RT 96%"
                bonuses={['+36 (36 points above the 60% line)', 'Default: every point counts once']}
                total="+36 pts"
                isPositive={true}
              />
              <ScoreExample
                title="Double points above 90%"
                avgScore="RT 96%, in a league with double points on"
                bonuses={['+30 (30 points above the 60% line, up to 90%)', '+12 (2 x 6 points above 90)']}
                total="+42 pts"
                isPositive={true}
              />
              <ScoreExample
                title="Certified Crowd-Pleaser"
                avgScore="RT 84%"
                bonuses={['+24 (24 points above the 60% line)']}
                total="+24 pts"
                isPositive={true}
              />
              <ScoreExample
                title="Right at the Line"
                avgScore="RT 60%"
                bonuses={['Exactly at the Fresh baseline']}
                total="0 pts"
                isPositive={true}
              />
              <ScoreExample
                title="Rotten"
                avgScore="RT 35%"
                bonuses={['-15 at 40%, tapering below', 'Losses cap out near -20']}
                total="-16 pts"
                isPositive={false}
              />
              <ScoreExample
                title="Counterpick on a hit"
                avgScore="RT 96%, counterpicked"
                bonuses={['A counterpick loses whatever the movie earns', '-42 in a league with double points on']}
                total="-36 pts"
                isPositive={false}
              />
            </div>

            <div className="alert alert-warning mt-6">
              <p>
                <strong>Score Source:</strong> Points come from one number, the movie&apos;s Rotten
                Tomatoes critic score. 60% is break-even: above it a movie earns points, below it a movie
                loses them. Scores update nightly, even before release if critics review early, but
                a movie&apos;s points only count toward your total once it releases - until then its
                score shows as Pre-release. A movie without a critic score yet shows as Pending.
              </p>
              <p className="type-meta mt-2">
                <RottenTomatoesNotice />
              </p>
            </div>
          </Section>

          {/* Pickups & drops */}
          <Section id="pickups" icon={<CircleDollarSign className="w-5 h-5" />} title="Pickups & drops">
            <p>
              After the draft, you can still acquire new movies through the pickup (waiver) system.
              Use your fantasy budget to bid on undrafted movies.
            </p>

            <div className="card p-5 mb-4">
              <h3 className="type-label text-foreground mb-3">Fantasy Budget bidding</h3>
              <p className="type-body-sm mb-3">
                Your <strong>Fantasy Budget</strong> is your currency for pickups.
                Each league sets a budget amount (e.g., $100) that you can use throughout the season.
              </p>
              <ul className="type-body-sm space-y-2">
                <li className="flex items-start gap-2">
                  <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>Bid on available movies. If another team outbids you, you&apos;re told the new amount and get time to raise your bid</span>
                </li>
                <li className="flex items-start gap-2">
                  <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>When bidding closes, the highest bid wins if that team has a roster slot and budget left. If not, the movie goes to the next eligible bidder at their own bid</span>
                </li>
                <li className="flex items-start gap-2">
                  <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>Winning bid amount is deducted from your fantasy budget</span>
                </li>
                <li className="flex items-start gap-2">
                  <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>Budget doesn&apos;t reset - spend wisely!</span>
                </li>
                <li className="flex items-start gap-2">
                  <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>Movies that already have a critic score can&apos;t be bid on or traded</span>
                </li>
              </ul>
            </div>

            <div className="card p-5">
              <h3 className="type-label text-foreground mb-3">Dropping movies</h3>
              <p className="type-body-sm">
                You can drop movies from your roster to make room for pickups. Dropped movies
                become available for other teams to claim. Consider dropping movies that:
              </p>
              <ul className="type-body-sm mt-3 space-y-2">
                <li className="flex items-start gap-2">
                  <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>Have been indefinitely delayed</span>
                </li>
                <li className="flex items-start gap-2">
                  <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>Already released with poor scores</span>
                </li>
                <li className="flex items-start gap-2">
                  <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                  <span>You need to free up roster space</span>
                </li>
              </ul>
            </div>
          </Section>

          {/* Trading */}
          <Section id="trading" icon={<Handshake className="w-5 h-5" />} title="Trading">
            <p>
              Trade movies with other managers to improve your roster. Both parties must agree
              for a trade to go through.
            </p>

            <div className="grid md:grid-cols-2 gap-4 mb-4">
              <div className="card p-5">
                <h3 className="type-label text-foreground mb-3">Proposing a trade</h3>
                <ul className="type-body-sm space-y-2">
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span>Select movies from your roster to offer</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span>Select movies you want in return</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span>Send the proposal to the other manager</span>
                  </li>
                </ul>
              </div>

              <div className="card p-5">
                <h3 className="type-label text-foreground mb-3">Responding to trades</h3>
                <ul className="type-body-sm space-y-2">
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span><strong>Accept:</strong> Trade goes through after the league&apos;s review period, or within a few minutes if the league has none</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span><strong>Reject:</strong> Trade is cancelled</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <ArrowRight className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" />
                    <span><strong>Counter:</strong> Modify and send back</span>
                  </li>
                </ul>
              </div>
            </div>

            <div className="alert alert-info">
              <p>
                <strong>League Owner Veto:</strong> League owners can veto trades that appear
                unfair or collusive. Use this power responsibly!
              </p>
            </div>
          </Section>

          {/* Discord bot */}
          <Section id={DISCORD_GUIDE_ID} icon={<DiscordIcon className="w-5 h-5" />} title="Discord bot">
            <p>
              Bring your league into your Discord server. The Fantasy Reel bot posts draft picks, bid results,
              trades, and score updates to the channel you choose, and answers commands like standings and
              rosters without leaving the chat.
            </p>
            <div className="card p-5">
              <DiscordBotGuide />
            </div>
          </Section>

          {/* CTA */}
          <div className="card p-8 text-center border-gold/30 bg-gradient-to-br from-surface to-gold-muted/10">
            <h2 className="type-panel text-foreground mb-3">
              Ready to play?
            </h2>
            <p className="text-foreground-secondary mb-6 max-w-md mx-auto">
              Create a league and invite your friends, or join an existing league to start drafting movies!
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Link href={publicView ? '/signup' : '/dashboard'} className="btn btn-primary">
                {publicView ? 'Start a league' : 'Go to dashboard'}
              </Link>
              <Link href={publicView ? '/login' : '/movies'} className="btn btn-secondary">
                {publicView ? 'Sign in' : 'Browse movies'}
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
