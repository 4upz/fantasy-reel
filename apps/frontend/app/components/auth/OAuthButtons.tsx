'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import DiscordLoginButton from './DiscordLoginButton'
import GoogleLoginButton from './GoogleLoginButton'

function ButtonsWithNext(): React.ReactElement {
  const next = useSearchParams().get('next') ?? undefined
  return (
    <>
      <GoogleLoginButton redirectTo={next} />
      <DiscordLoginButton redirectTo={next} />
    </>
  )
}

/** Google and Discord sign-in, returning to the page's `next` path afterwards. */
export default function OAuthButtons(): React.ReactElement {
  return (
    <Suspense fallback={<><GoogleLoginButton /><DiscordLoginButton /></>}>
      <ButtonsWithNext />
    </Suspense>
  )
}
