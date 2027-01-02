'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

interface FooterLink {
  label: string
  href: string
  testId: string
}

/** Add new company or policy pages here; every footer picks them up. */
const FOOTER_LINKS: FooterLink[] = [
  { label: 'About', href: '/about', testId: 'footer-about-link' },
  { label: 'Press', href: '/press', testId: 'footer-press-link' },
  { label: 'Terms of service', href: '/terms', testId: 'footer-terms-link' },
  { label: 'Privacy policy', href: '/privacy', testId: 'footer-privacy-link' },
]

/** Text links to the About and Press pages and the site's policy pages, shown in every footer. */
export default function FooterLinks(): React.ReactElement {
  const pathname = usePathname()

  return (
    <ul className="flex flex-wrap justify-center gap-x-1">
      {FOOTER_LINKS.map(({ label, href, testId }) => (
        <li key={href}>
          {/* Rarely opened: don't fetch the page every time a footer scrolls into view. */}
          <Link
            href={href}
            prefetch={false}
            className="type-label inline-flex min-h-11 items-center rounded-lg px-2 text-foreground-secondary underline-offset-4 transition-colors hover:text-gold hover:underline aria-[current=page]:text-foreground"
            aria-current={pathname === href ? 'page' : undefined}
            data-testid={testId}
          >
            {label}
          </Link>
        </li>
      ))}
    </ul>
  )
}
