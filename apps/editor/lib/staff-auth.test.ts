import { afterEach, describe, expect, test } from 'bun:test'
import {
  createKpAccessToken,
  createStaffSessionValue,
  guardStaffApi,
  STAFF_SESSION_MS,
  staffAuthStatus,
  verifyKpAccessToken,
  verifyStaffSessionValue,
} from './staff-auth'

const OFFER_ID = '11111111-2222-3333-4444-555555555555'

/** The gate reads env at call time — flip NODE_ENV/STAFF_PASSWORD per test. */
const initialEnv = {
  NODE_ENV: process.env.NODE_ENV,
  STAFF_PASSWORD: process.env.STAFF_PASSWORD,
}

function setEnv(nodeEnv: string, password: string | undefined): void {
  ;(process.env as Record<string, string | undefined>).NODE_ENV = nodeEnv
  if (password === undefined) delete process.env.STAFF_PASSWORD
  else process.env.STAFF_PASSWORD = password
}

afterEach(() => {
  setEnv(initialEnv.NODE_ENV ?? 'test', initialEnv.STAFF_PASSWORD)
})

function apiRequest(headers: Record<string, string> = {}): Request {
  return new Request('http://localhost/api/offers/x/kp', { headers })
}

describe('staff session cookie', () => {
  test('round-trips and expires after 8 hours', () => {
    setEnv('production', 'secret-1')
    const value = createStaffSessionValue(1_000_000)
    expect(verifyStaffSessionValue(value, 1_000_000)).toBe(true)
    expect(verifyStaffSessionValue(value, 1_000_000 + STAFF_SESSION_MS - 1)).toBe(true)
    expect(verifyStaffSessionValue(value, 1_000_000 + STAFF_SESSION_MS)).toBe(false)
  })

  test('rejects tampered value and foreign key', () => {
    setEnv('production', 'secret-1')
    const value = createStaffSessionValue()
    expect(verifyStaffSessionValue(`9${value.slice(1)}`)).toBe(false)
    setEnv('production', 'secret-2')
    expect(verifyStaffSessionValue(value)).toBe(false)
  })
})

describe('staffAuthStatus', () => {
  test('development is open regardless of password', () => {
    setEnv('development', undefined)
    expect(staffAuthStatus(undefined)).toBe('open')
  })

  test('production without password is unconfigured', () => {
    setEnv('production', undefined)
    expect(staffAuthStatus(undefined)).toBe('unconfigured')
  })

  test('production with password: cookie decides', () => {
    setEnv('production', 'secret-1')
    expect(staffAuthStatus(undefined)).toBe('unauthorized')
    expect(staffAuthStatus(createStaffSessionValue())).toBe('authorized')
  })
})

describe('guardStaffApi', () => {
  test('open in development', () => {
    setEnv('development', undefined)
    expect(guardStaffApi(apiRequest())).toBeNull()
  })

  test('503 when unconfigured in production', () => {
    setEnv('production', undefined)
    expect(guardStaffApi(apiRequest())?.status).toBe(503)
  })

  test('401 without credentials, ok with Bearer or cookie', () => {
    setEnv('production', 'secret-1')
    expect(guardStaffApi(apiRequest())?.status).toBe(401)
    expect(guardStaffApi(apiRequest({ authorization: 'Bearer wrong' }))?.status).toBe(401)
    expect(guardStaffApi(apiRequest({ authorization: 'Bearer secret-1' }))).toBeNull()
    const cookie = `other=1; staff_session=${createStaffSessionValue()}`
    expect(guardStaffApi(apiRequest({ cookie }))).toBeNull()
  })
})

describe('KP access token', () => {
  test('grants exactly its own offer', () => {
    setEnv('production', 'secret-1')
    const token = createKpAccessToken(OFFER_ID)
    expect(token).not.toBeNull()
    expect(verifyKpAccessToken(OFFER_ID, token)).toBe(true)
    expect(verifyKpAccessToken(OFFER_ID.replace('1', '2'), token)).toBe(false)
    expect(verifyKpAccessToken(OFFER_ID, 'forged')).toBe(false)
  })

  test('absent while open or unconfigured', () => {
    setEnv('development', 'secret-1')
    expect(createKpAccessToken(OFFER_ID)).toBeNull()
    setEnv('production', undefined)
    expect(createKpAccessToken(OFFER_ID)).toBeNull()
    expect(verifyKpAccessToken(OFFER_ID, 'anything')).toBe(false)
  })
})
