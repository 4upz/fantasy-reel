import type { Metadata } from 'next'
import HowToPlayContent from '@/app/components/HowToPlayContent'
import MarketingHeader from '@/app/components/landing/MarketingHeader'
import SiteFooter from '@/app/components/landing/SiteFooter'
import styles from '@/app/components/landing/landing.module.css'

export const metadata: Metadata = {
  title: 'How to Play',
  description: 'How a Fantasy Reel season works: drafting upcoming movies, scoring from critic reviews, pickups, trades, and counterpicks.',
  alternates: { canonical: '/how-to-play' },
}

export default function HowToPlayPage(): React.ReactElement {
  return (
    <div className={`min-h-screen bg-background ${styles.page}`}>
      <MarketingHeader currentPage="how-to-play" />
      <main id="main-content" tabIndex={-1}>
        <HowToPlayContent publicView />
      </main>
      <SiteFooter />
    </div>
  )
}
