import type { Metadata } from 'next'

// The page is a client component, so its title lives here.
export const metadata: Metadata = {
  title: 'Create your account',
  description: 'Create a free Fantasy Reel account and start a fantasy movie league with your friends.',
  alternates: { canonical: '/signup' },
}

export default function SignupLayout({ children }: { children: React.ReactNode }) {
  return children
}
