import type { Metadata } from 'next'

// The page is a client component, so its title lives here.
export const metadata: Metadata = {
  title: 'Sign in',
  description: 'Sign in to Fantasy Reel to check your leagues, roster, and standings.',
  alternates: { canonical: '/login' },
}

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children
}
