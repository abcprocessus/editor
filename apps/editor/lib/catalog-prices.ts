/**
 * Runtime price registry keyed by StroyPilot catalog codes — the single place
 * both bundles read prices from. Isomorphic and pure (no fs, no React): the
 * server feeds it from `catalog-mirror.ts`, the client from `GET /api/catalog`.
 *
 * Every price has a hardcoded fallback (the pre-mirror POC constants), so the
 * configurator keeps working when the CRM/mirror is unavailable — a missing
 * code logs a warning instead of breaking the total.
 */

/** StroyPilot catalog codes the configurator prices by. */
export type CatalogPriceCode =
  | 'МОД-К-63'
  | 'МОД-К-20'
  | 'МОД-К-40'
  | 'ОКН-ДВ-1510'
  | 'КМП-WBOX'
  | 'КМП-КЛЮЧ'

/** Pre-mirror POC prices (BYN) — used whenever the mirror lacks a code. */
export const FALLBACK_PRICES_BYN: Record<CatalogPriceCode, number> = {
  'МОД-К-63': 9800,
  'МОД-К-20': 9200,
  'МОД-К-40': 17800,
  'ОКН-ДВ-1510': 450,
  'КМП-WBOX': 350,
  'КМП-КЛЮЧ': 780,
}

export type AppliedCatalogPrice = { code: string; salePriceByn: number }

let appliedPrices: Partial<Record<CatalogPriceCode, number>> = {}
let appliedSyncedAt: string | null = null
let version = 0
const listeners = new Set<() => void>()
const warnedCodes = new Set<CatalogPriceCode>()

function isKnownCode(code: string): code is CatalogPriceCode {
  return Object.hasOwn(FALLBACK_PRICES_BYN, code)
}

/** Current price for a code: mirrored when present, fallback otherwise. */
export function catalogPriceByn(code: CatalogPriceCode): number {
  const mirrored = appliedPrices[code]
  if (typeof mirrored === 'number') return mirrored
  // Only warn when a mirror WAS applied but is missing the code — before any
  // sync the fallbacks are the expected state, not a data problem.
  if (appliedSyncedAt !== null && !warnedCodes.has(code)) {
    warnedCodes.add(code)
    console.warn(
      `[catalog] код ${code} отсутствует в зеркале каталога — используется цена по умолчанию ${FALLBACK_PRICES_BYN[code]} BYN`,
    )
  }
  return FALLBACK_PRICES_BYN[code]
}

/** Replace the registry contents with a mirror snapshot. Unknown codes are ignored. */
export function applyCatalogPrices(items: AppliedCatalogPrice[], syncedAt: string): void {
  const next: Partial<Record<CatalogPriceCode, number>> = {}
  for (const item of items) {
    if (isKnownCode(item.code) && Number.isFinite(item.salePriceByn) && item.salePriceByn >= 0) {
      next[item.code] = item.salePriceByn
    }
  }
  appliedPrices = next
  appliedSyncedAt = syncedAt
  warnedCodes.clear()
  version += 1
  for (const listener of listeners) listener()
}

/** ISO date of the applied mirror sync; null until a mirror is applied. */
export function catalogPricesSyncedAt(): string | null {
  return appliedSyncedAt
}

/** Monotonic change counter — `useSyncExternalStore` snapshot for React. */
export function catalogPricesVersion(): number {
  return version
}

/** Subscribe to registry changes — `useSyncExternalStore` contract. */
export function subscribeCatalogPrices(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
