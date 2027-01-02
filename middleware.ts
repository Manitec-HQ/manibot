import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { AUTH_COOKIE, isOwnerAuth } from './lib/one-owner'

export function middleware(request: NextRequest) {
  const auth = request.cookies.get(AUTH_COOKIE)
  const isLoginPage = request.nextUrl.pathname === '/login'
  const allowed = auth?.value === process.env.GATE_PASSWORD || isOwnerAuth(auth?.value)

  if (!allowed && !isLoginPage) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  return NextResponse.next()
}

export const config = {
  // Excludes: _next assets, favicon, API login, sw.js, manifest, icons, offline page, and .well-known (for TWA assetlinks)
  matcher: ['/((?!_next|favicon.ico|api/login|sw\\.js|manifest\\.webmanifest|icons|offline\\.html|\\.well-known).*)']
}
