import { updateSession } from '@/utils/supabase/middleware'
import { NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  return await updateSession(request)
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - api (API routes — they handle their own auth)
     * - .well-known (app association files Apple fetches signed out)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * - manifest.webmanifest (public installation metadata)
     * - robots.txt, sitemap.xml (crawlers fetch these signed out)
     */
    '/((?!api|\\.well-known|_next/static|_next/image|favicon.ico|manifest\\.webmanifest$|robots\\.txt$|sitemap\\.xml$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
