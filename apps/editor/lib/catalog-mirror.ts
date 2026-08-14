/**
 * Server-side loader for the local StroyPilot catalog mirror —
 * `apps/editor/data/catalog-mirror.json`, written by `scripts/pull-catalog.mjs`.
 *
 * Server-only (fs reads); the browser gets the same prices via
 * `GET /api/catalog`. The file is re-read when its mtime changes, so a re-run
 * of the pull script takes effect without restarting the dev server.
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { applyCatalogPrices } from './catalog-prices'

export type CatalogMirrorItem = {
  code: string
  name: string
  unit: string
  salePriceByn: number
  taxRate: number
}

export type CatalogMirror = {
  /** ISO timestamp of the pull that produced the file. */
  syncedAt: string
  items: CatalogMirrorItem[]
}

/**
 * `next dev` runs with cwd = `apps/editor`; a production start could run from
 * the workspace root — check the local path first, then the rooted one.
 */
function mirrorPath(): string {
  const local = path.join(process.cwd(), 'data', 'catalog-mirror.json')
  if (existsSync(local)) return local
  return path.join(process.cwd(), 'apps', 'editor', 'data', 'catalog-mirror.json')
}

let cached: { mtimeMs: number; mirror: CatalogMirror } | null = null
let warnedUnreadable = false

/** The mirror file contents (mtime-cached); null when missing or unreadable. */
export function loadCatalogMirror(): CatalogMirror | null {
  try {
    const file = mirrorPath()
    const mtimeMs = statSync(file).mtimeMs
    if (cached && cached.mtimeMs === mtimeMs) return cached.mirror
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as CatalogMirror
    if (typeof parsed?.syncedAt !== 'string' || !Array.isArray(parsed?.items)) {
      throw new Error('catalog-mirror.json: ожидались поля {syncedAt, items[]}')
    }
    cached = { mtimeMs, mirror: parsed }
    warnedUnreadable = false
    return parsed
  } catch (error) {
    if (!warnedUnreadable) {
      warnedUnreadable = true
      console.warn('[catalog] зеркало каталога недоступно — работаем на ценах по умолчанию', error)
    }
    return null
  }
}

let lastApplied: CatalogMirror | null = null

/**
 * Load the mirror and push its prices into the shared registry (idempotent
 * per file version). Call before any server-side price computation.
 */
export function applyCatalogMirrorPrices(): CatalogMirror | null {
  const mirror = loadCatalogMirror()
  if (mirror && mirror !== lastApplied) {
    applyCatalogPrices(
      mirror.items.map(({ code, salePriceByn }) => ({ code, salePriceByn })),
      mirror.syncedAt,
    )
    lastApplied = mirror
  }
  return mirror
}
