import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/utils/siteUrl'

/**
 * Everything behind sign-in, plus endpoints. Two routes are left out on purpose:
 * /join, so link-preview bots that obey robots.txt can unfurl invite links, and
 * /unsubscribe, whose own noindex only works if crawlers can read the page.
 */
const DISALLOWED_PATHS = [
  '/api/',
  '/auth/',
  '/admin',
  '/dashboard',
  '/error',
  '/help',
  '/league/',
  '/movies',
  '/reset-password',
  '/settings',
  '/wishlist',
]

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: DISALLOWED_PATHS },
    sitemap: `${SITE_URL}/sitemap.xml`,
  }
}
