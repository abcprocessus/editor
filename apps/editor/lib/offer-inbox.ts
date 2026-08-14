/**
 * Server-side reader for the offers inbox — `<root>/offers/offers.jsonl`, the
 * append-only file `/api/offers` writes. Records hold PII (name + phone), so
 * anything that leaves the server for a page render goes through `maskPhone`.
 *
 * Server-only: imported by `/staff` and the offers API routes. Type-only
 * dependency on `poc-config` — no scene store on the server.
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { type ContactChannel, isContactChannel } from './offer-contact'
import { offersDir } from './offer-kp'
import type { PocConfig } from './poc-config'

export type StoredOfferContact = {
  name: string
  phone: string
  email?: string
  city?: string
  channel?: ContactChannel
  comment?: string
}

export type StoredOffer = {
  id: string
  receivedAt: string
  contact: StoredOfferContact
  /**
   * Stored verbatim by the API; the envelope (schemaVersion, modules array)
   * was validated at intake, so the wire type is trusted here.
   */
  config: PocConfig
  priceByn: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseOfferLine(line: string): StoredOffer | null {
  let raw: unknown
  try {
    raw = JSON.parse(line)
  } catch {
    return null
  }
  if (!isRecord(raw)) return null
  const { id, receivedAt, contact, config, priceByn } = raw
  if (typeof id !== 'string' || typeof receivedAt !== 'string') return null
  if (!isRecord(contact) || typeof contact.name !== 'string' || typeof contact.phone !== 'string') {
    return null
  }
  if (!isRecord(config) || !Array.isArray(config.modules)) return null
  if (typeof priceByn !== 'number' || !Number.isFinite(priceByn)) return null
  const optionalString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.length > 0 ? value : undefined
  return {
    id,
    receivedAt,
    contact: {
      name: contact.name,
      phone: contact.phone,
      email: optionalString(contact.email),
      city: optionalString(contact.city),
      channel: isContactChannel(contact.channel) ? contact.channel : undefined,
      comment: optionalString(contact.comment),
    },
    config: {
      ...(config as unknown as PocConfig),
      openings: Array.isArray(config.openings) ? (config.openings as PocConfig['openings']) : [],
    },
    priceByn,
  }
}

/** All stored offers, newest first. Corrupt lines are skipped, not fatal. */
export async function readOffers(): Promise<StoredOffer[]> {
  const file = path.join(offersDir(), 'offers.jsonl')
  if (!existsSync(file)) return []
  const text = await readFile(file, 'utf8')
  const offers = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map(parseOfferLine)
    .filter((offer): offer is StoredOffer => offer !== null)
  // receivedAt is ISO-8601 UTC — lexicographic order IS chronological order.
  offers.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
  return offers
}

export async function findOffer(id: string): Promise<StoredOffer | null> {
  const offers = await readOffers()
  return offers.find((offer) => offer.id === id) ?? null
}

/** Mask every digit except the last 4, keeping the formatting: `+375 29 123-45-67` → `+••• •• ••3-45-67`. */
export function maskPhone(phone: string): string {
  const digitCount = (phone.match(/\d/g) ?? []).length
  let toMask = Math.max(0, digitCount - 4)
  return phone.replace(/\d/g, (digit) => {
    if (toMask > 0) {
      toMask -= 1
      return '•'
    }
    return digit
  })
}

/** Keep the first character of the local part and the domain's registrable tail: `anna@domain.com` → `a•••@d.com`. */
export function maskEmail(email: string): string {
  const at = email.indexOf('@')
  if (at <= 0) return '•••'
  const domain = email.slice(at + 1)
  const lastDot = domain.lastIndexOf('.')
  const maskedDomain =
    lastDot > 0 ? `${domain[0]}${domain.slice(lastDot)}` : `${domain[0] ?? ''}•••`
  return `${email[0]}•••@${maskedDomain}`
}

/** `2026-08-14T12:43:03.814Z` → `14.08.2026 15:43` (server-local time). */
export function formatOfferDateRu(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}
