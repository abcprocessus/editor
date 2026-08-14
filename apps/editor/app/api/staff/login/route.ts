import { NextResponse } from 'next/server'
import {
  createStaffSessionValue,
  STAFF_COOKIE,
  STAFF_SESSION_MS,
  staffAuthOpen,
  verifyStaffPassword,
} from '@/lib/staff-auth'

export const dynamic = 'force-dynamic'

/**
 * `POST /api/staff/login` — the /staff/login form target. Verifies the shared
 * password and answers with a redirect: to `/staff` with the signed HttpOnly
 * session cookie on success, back to the form with `?error=…` otherwise.
 */
export async function POST(request: Request) {
  const redirectTo = (path: string) => NextResponse.redirect(new URL(path, request.url), 303)

  if (staffAuthOpen()) return redirectTo('/staff')
  if (!process.env.STAFF_PASSWORD) return redirectTo('/staff/login?error=unconfigured')

  let password = ''
  try {
    const form = await request.formData()
    password = String(form.get('password') ?? '')
  } catch {
    // not form data — fall through to the failed-login redirect
  }
  if (!(password && verifyStaffPassword(password))) {
    return redirectTo('/staff/login?error=wrong')
  }

  const response = redirectTo('/staff')
  response.cookies.set(STAFF_COOKIE, createStaffSessionValue(), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.floor(STAFF_SESSION_MS / 1000),
    // Not `secure`: the POC serves plain HTTP behind `next start`. Set
    // STAFF_COOKIE_SECURE=1 once the deployment terminates TLS.
    secure: process.env.STAFF_COOKIE_SECURE === '1',
  })
  return response
}
