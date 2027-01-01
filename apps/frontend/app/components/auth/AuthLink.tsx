'use client'

import { Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { withNextPath } from '@/utils/redirect'

interface Props {
  href: string
  className?: string
  children: React.ReactNode
}

function LinkWithNext({ href, ...props }: Props): React.ReactElement {
  return <Link href={withNextPath(href, useSearchParams().get('next'))} {...props} />
}

/**
 * A link between the sign-in and sign-up pages that carries `next` along, so
 * someone who followed an invite link can switch pages without losing it.
 */
export default function AuthLink(props: Props): React.ReactElement {
  return (
    <Suspense fallback={<Link {...props} />}>
      <LinkWithNext {...props} />
    </Suspense>
  )
}
