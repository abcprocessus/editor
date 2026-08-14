/**
 * deal.handoff — push a configurator offer into the StroyPilot CRM as
 * client + project + draft estimate («смета»).
 *
 * Server-only (fs + network): imported by `/staff` and
 * `POST /api/offers/[id]/handoff`. Talks to the CRM dev instance over its
 * Bearer-token HTTP API (env STROYPILOT_URL/EMAIL/PASSWORD, defaults matching
 * `scripts/seed-stroypilot-catalog.mjs`): login-or-bootstrap, and a re-login
 * retry on 401 because the memory-mode CRM forgets tokens on restart.
 *
 * Idempotency: every successful handoff appends a receipt line to
 * `<root>/offers/handoffs.jsonl` ({offerId, at, receipt}); an offer that
 * already has a receipt is never pushed again — callers get the stored
 * receipt with `already: true`.
 *
 * Money: CRM catalog `salePrice` values ARE the configurator prices
 * (`catalog-prices.ts` fallbacks / mirror), so the quote's net total
 * (`totals.net`, без НДС) is the number that matches the offer's `priceByn`.
 * The CRM adds VAT on top of it (catalog positions are seeded with
 * taxRate 20), so the CRM's «Итого с НДС» is net × 1.2 by design.
 * `receipt.totalByn` = totals.net rounded to kopecks.
 *
 * Rounding: the package line goes in as quantity = areaM2 (unit м², one
 * decimal, same rounding as `recomputeOfferPriceByn`) × the per-m² catalog
 * price, while the configurator rounds the package *product* to whole BYN.
 * With the current prices (multiples of 10 BYN/м²) both are identical; a
 * non-multiple-of-10 per-m² price could make totals differ by < 0.5 BYN.
 */

import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { MODULE_SIZE_CODES, moduleSizeIdFor } from './base-models'
import type { CatalogPriceCode } from './catalog-prices'
import type { StoredOffer } from './offer-inbox'
import { offersDir } from './offer-kp'

const BASE_URL = (process.env.STROYPILOT_URL ?? 'http://localhost:8797').replace(/\/+$/, '')
const EMAIL = process.env.STROYPILOT_EMAIL ?? 'owner@configurator.local'
const PASSWORD = process.env.STROYPILOT_PASSWORD ?? 'configurator-poc-2026'

/** КМП catalog code per paid equipment package; `shell` IS the base price — no line. */
const PACKAGE_CODES: Record<string, CatalogPriceCode> = {
  whitebox: 'КМП-WBOX',
  turnkey: 'КМП-КЛЮЧ',
}

export type HandoffReceipt = {
  clientId: string
  projectId: string
  quoteId: string
  /** CRM estimate number, e.g. «СМ-000001». */
  quoteNumber: string
  /** Quote net total (без НДС) — the configurator-facing price, see module doc. */
  totalByn: number
}

export type HandoffResult = { already: boolean; receipt: HandoffReceipt }

// ————————————————————————————— CRM HTTP client —————————————————————————————

class CrmError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function rawApi(
  base: string,
  pathname: string,
  { method = 'GET', token, body }: { method?: string; token?: string; body?: unknown } = {},
): Promise<any> {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    // non-JSON error body — keep the raw text for the error message
  }
  if (!response.ok) {
    const detail =
      (data as { error?: string } | null)?.error ??
      (text ? text.slice(0, 300) : response.statusText)
    throw new CrmError(`${method} ${pathname} → ${response.status}: ${detail}`, response.status)
  }
  return data
}

/**
 * Authenticate against the CRM: try /auth/login, fall back to /auth/bootstrap
 * (the memory-mode dev CRM allows exactly one bootstrap per process — the same
 * dance the seed/pull scripts do). Resolves to a Bearer token.
 */
export async function login(
  url: string = BASE_URL,
  email: string = EMAIL,
  password: string = PASSWORD,
): Promise<string> {
  const base = url.replace(/\/+$/, '')
  try {
    const result = await rawApi(base, '/auth/login', {
      method: 'POST',
      body: { email, password },
    })
    return result.token as string
  } catch (error) {
    console.warn(`[handoff] вход в CRM не удался (${(error as Error).message}), пробуем bootstrap…`)
    const result = await rawApi(base, '/auth/bootstrap', {
      method: 'POST',
      body: {
        organization: 'Конфигуратор модульных домов',
        country: 'BY',
        email,
        password,
      },
    })
    return result.token as string
  }
}

/** Process-wide token cache; a 401 clears it and `api` re-logins once. */
let cachedToken: string | null = null

/**
 * Authenticated CRM call with the re-login-on-401 wrapper: the dev CRM keeps
 * sessions in memory, so a restart invalidates our cached token mid-flight.
 */
async function api(pathname: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
  cachedToken ??= await login()
  try {
    return await rawApi(BASE_URL, pathname, { ...init, token: cachedToken })
  } catch (error) {
    if (!(error instanceof CrmError) || error.status !== 401) throw error
    cachedToken = await login()
    return rawApi(BASE_URL, pathname, { ...init, token: cachedToken })
  }
}

// ————————————————————————————— receipts (idempotency) ————————————————————————

function handoffsPath(): string {
  return path.join(offersDir(), 'handoffs.jsonl')
}

/** All stored receipts keyed by offer id (first write wins — receipts are immutable). */
export async function readHandoffReceipts(): Promise<Map<string, HandoffReceipt>> {
  const receipts = new Map<string, HandoffReceipt>()
  const file = handoffsPath()
  if (!existsSync(file)) return receipts
  const text = await readFile(file, 'utf8')
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed) as { offerId?: unknown; receipt?: HandoffReceipt }
      if (typeof parsed.offerId === 'string' && parsed.receipt && !receipts.has(parsed.offerId)) {
        receipts.set(parsed.offerId, parsed.receipt)
      }
    } catch {
      // corrupt line — skip, same policy as the offers inbox
    }
  }
  return receipts
}

export async function findHandoffReceipt(offerId: string): Promise<HandoffReceipt | null> {
  return (await readHandoffReceipts()).get(offerId) ?? null
}

async function appendHandoffReceipt(offerId: string, receipt: HandoffReceipt): Promise<void> {
  await mkdir(offersDir(), { recursive: true })
  await appendFile(
    handoffsPath(),
    `${JSON.stringify({ offerId, at: new Date().toISOString(), receipt })}\n`,
    'utf8',
  )
}

// ————————————————————————————— offer → CRM positions —————————————————————————

type QuotePosition = { section: SectionTitle; code: string; quantity: number }

const SECTION_TITLES = ['Коробка', 'Окна и двери', 'Комплектация'] as const
type SectionTitle = (typeof SECTION_TITLES)[number]

/**
 * Flatten an offer config into catalog-coded positions: modules grouped by
 * typоразмер (qty = count), windows (qty = count), paid package (qty = м²).
 * Throws when a module has no sizes (pre-poc-1 config) or a non-standard
 * footprint — there is no catalog code to hand off then.
 */
function offerPositions(offer: StoredOffer): QuotePosition[] {
  const moduleQty = new Map<string, number>()
  let areaM2 = 0
  offer.config.modules.forEach((module, index) => {
    const { width, length } = module
    if (typeof width !== 'number' || typeof length !== 'number' || width <= 0 || length <= 0) {
      throw new Error(
        `модуль ${index + 1} без размеров — конфигурация до poc-1 не передаётся в CRM`,
      )
    }
    const sizeId = moduleSizeIdFor(width, length)
    if (!sizeId) {
      throw new Error(
        `модуль ${index + 1} (${width}×${length} м) не совпадает ни с одним типоразмером каталога`,
      )
    }
    const code = MODULE_SIZE_CODES[sizeId]
    moduleQty.set(code, (moduleQty.get(code) ?? 0) + 1)
    areaM2 += Math.round(width * length * 10) / 10
  })
  areaM2 = Math.round(areaM2 * 10) / 10

  const positions: QuotePosition[] = [...moduleQty].map(([code, quantity]) => ({
    section: 'Коробка',
    code,
    quantity,
  }))

  const windows = offer.config.openings.filter((opening) => opening.type === 'window').length
  if (windows > 0) {
    positions.push({ section: 'Окна и двери', code: 'ОКН-ДВ-1510', quantity: windows })
  }

  const packageCode = PACKAGE_CODES[offer.config.package ?? '']
  if (packageCode) {
    positions.push({ section: 'Комплектация', code: packageCode, quantity: areaM2 })
  }

  return positions
}

/** Keep only the digits of a phone — the comparison key for find-or-create. */
function phoneDigits(phone: string): string {
  return phone.replace(/\D/g, '')
}

// ————————————————————————————— the handoff flow ——————————————————————————————

/**
 * Push one offer into the CRM. Skips (with the stored receipt) when the offer
 * was already handed off; otherwise: find-or-create the client by phone,
 * create a prospect project + draft quote, add the three sections and the
 * catalog-coded lines, store and return the receipt.
 */
export async function handoffOffer(offer: StoredOffer): Promise<HandoffResult> {
  const existing = await findHandoffReceipt(offer.id)
  if (existing) return { already: true, receipt: existing }

  const shortId = offer.id.slice(0, 8)
  const positions = offerPositions(offer)

  // Catalog codes → CRM item ids. A missing code means the catalog was never
  // seeded — point straight at the fix.
  const catalogItems = (await api('/catalog/items')) as { id: string; code: string }[]
  const itemIdByCode = new Map(catalogItems.map((item) => [String(item.code), String(item.id)]))
  for (const position of positions) {
    if (!itemIdByCode.has(position.code)) {
      throw new Error(
        `в каталоге CRM нет кода ${position.code} — выполните scripts/seed-stroypilot-catalog.mjs`,
      )
    }
  }

  // Find-or-create the client by phone digits. The CRM's ?q= is a plain
  // substring match over the *stored* (formatted) phone, so after the digits
  // query we still compare digit-normalized numbers over the full list.
  const digits = phoneDigits(offer.contact.phone)
  type CrmClient = { id: string; phone?: string }
  let client = ((await api(`/clients?q=${encodeURIComponent(digits)}`)) as CrmClient[]).find(
    (row) => phoneDigits(String(row.phone ?? '')) === digits,
  )
  client ??= ((await api('/clients')) as CrmClient[]).find(
    (row) => phoneDigits(String(row.phone ?? '')) === digits,
  )
  client ??= (await api('/clients', {
    method: 'POST',
    body: { clientType: 'person', name: offer.contact.name, phone: offer.contact.phone },
  })) as CrmClient

  const project = await api('/projects', {
    method: 'POST',
    body: {
      clientId: client.id,
      name: `Дом из конфигуратора ${shortId}`,
      status: 'prospect',
    },
  })

  const quote = await api('/quotes', {
    method: 'POST',
    body: { projectId: project.id, title: `Конфигуратор: заявка №${shortId}` },
  })

  const sectionIdByTitle = new Map<SectionTitle, string>()
  for (const title of SECTION_TITLES) {
    const section = await api(`/quotes/${quote.id}/sections`, { method: 'POST', body: { title } })
    sectionIdByTitle.set(title, section.id as string)
  }

  for (const position of positions) {
    await api(`/quotes/${quote.id}/lines`, {
      method: 'POST',
      body: {
        sectionId: sectionIdByTitle.get(position.section),
        catalogItemId: itemIdByCode.get(position.code),
        quantity: position.quantity,
      },
    })
  }

  const view = await api(`/quotes/${quote.id}`)
  const receipt: HandoffReceipt = {
    clientId: client.id,
    projectId: project.id as string,
    quoteId: quote.id as string,
    quoteNumber: String(view.number ?? quote.number ?? ''),
    totalByn: Math.round(Number(view.totals?.net ?? 0) * 100) / 100,
  }
  await appendHandoffReceipt(offer.id, receipt)
  return { already: false, receipt }
}
