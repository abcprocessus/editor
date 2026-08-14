/**
 * Shared-password gate for the staff surface — `/staff` and the sensitive
 * offers API routes (KP PDF, spec CSV, CRM handoff). One env var:
 *
 *   STAFF_PASSWORD — the shared password AND the HMAC key for the session
 *   cookie. Unset in production → the gated surface answers 503 («staff
 *   access not configured»); in development everything stays open so the
 *   dev workflow is unchanged.
 *
 * Session: HttpOnly cookie `staff_session` = `<expiresAtMs>.<hmacHex>` where
 * the HMAC-SHA256 of the expiry timestamp is keyed by STAFF_PASSWORD — no
 * server-side session store, restarts keep sessions valid, rotating the
 * password invalidates them all. Lifetime 8 hours.
 *
 * API routes also accept `Authorization: Bearer <STAFF_PASSWORD>` for curl.
 *
 * Server-only (node:crypto).
 */

import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'

export const STAFF_COOKIE = 'staff_session'
export const STAFF_SESSION_MS = 8 * 60 * 60 * 1000

function staffPassword(): string | null {
  const value = process.env.STAFF_PASSWORD
  return value ? value : null
}

/** Development keeps the whole staff surface open — no password, no cookie. */
export function staffAuthOpen(): boolean {
  return process.env.NODE_ENV !== 'production'
}

function sign(payload: string, key: string): string {
  return createHmac('sha256', key).update(payload).digest('hex')
}

function safeEqual(a: string, b: string): boolean {
  const aBuffer = Buffer.from(a)
  const bBuffer = Buffer.from(b)
  if (aBuffer.length !== bBuffer.length) return false
  return timingSafeEqual(aBuffer, bBuffer)
}

export function verifyStaffPassword(supplied: string): boolean {
  const password = staffPassword()
  return password !== null && safeEqual(supplied, password)
}

/** Signed cookie value for a fresh 8-hour session. Throws when no password is set. */
export function createStaffSessionValue(now = Date.now()): string {
  const password = staffPassword()
  if (!password) throw new Error('STAFF_PASSWORD не задан — сессия невозможна')
  const expiresAt = String(now + STAFF_SESSION_MS)
  return `${expiresAt}.${sign(expiresAt, password)}`
}

export function verifyStaffSessionValue(value: string | undefined, now = Date.now()): boolean {
  const password = staffPassword()
  if (!password || !value) return false
  const dot = value.indexOf('.')
  if (dot <= 0) return false
  const expiresAt = value.slice(0, dot)
  if (!/^\d{1,15}$/.test(expiresAt) || Number(expiresAt) <= now) return false
  return safeEqual(value.slice(dot + 1), sign(expiresAt, password))
}

export type StaffAuthStatus = 'open' | 'authorized' | 'unauthorized' | 'unconfigured'

/** Page-side gate decision from the session cookie value. */
export function staffAuthStatus(cookieValue: string | undefined): StaffAuthStatus {
  if (staffAuthOpen()) return 'open'
  if (!staffPassword()) return 'unconfigured'
  return verifyStaffSessionValue(cookieValue) ? 'authorized' : 'unauthorized'
}

function requestCookie(request: Request, name: string): string | undefined {
  const header = request.headers.get('cookie')
  if (!header) return undefined
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return undefined
}

/**
 * API-route gate: null when the request may proceed, otherwise the error
 * response to return as-is. Accepts the session cookie (browser) or
 * `Authorization: Bearer <STAFF_PASSWORD>` (curl/scripts).
 */
export function guardStaffApi(request: Request): NextResponse | null {
  if (staffAuthOpen()) return null
  if (!staffPassword()) {
    return NextResponse.json(
      { error: 'staff_access_not_configured', details: 'задайте STAFF_PASSWORD на сервере' },
      { status: 503 },
    )
  }
  const bearer = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (bearer && verifyStaffPassword(bearer)) return null
  if (verifyStaffSessionValue(requestCookie(request, STAFF_COOKIE))) return null
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
}

/**
 * Per-offer KP download token — lets the client who just submitted the offer
 * download their own KP PDF in production without the staff cookie. The token
 * is an HMAC of the offer id, so it grants exactly one offer's PDF and cannot
 * be forged for another. Returned inside `kpUrl` by `POST /api/offers`.
 * Null while the gate is open (dev) or unconfigured — no token needed/possible.
 */
export function createKpAccessToken(offerId: string): string | null {
  const password = staffPassword()
  if (staffAuthOpen() || !password) return null
  return sign(`kp:${offerId}`, password)
}

export function verifyKpAccessToken(offerId: string, token: string | null): boolean {
  const password = staffPassword()
  if (!(password && token)) return false
  return safeEqual(token, sign(`kp:${offerId}`, password))
}
