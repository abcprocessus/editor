import { NextResponse } from 'next/server'
import { applyCatalogMirrorPrices } from '@/lib/catalog-mirror'

export const dynamic = 'force-dynamic'

/**
 * Mirrored StroyPilot prices for the browser bundle — `/client` fetches this
 * once per page load and feeds `applyCatalogPrices`. Only code + price cross
 * the wire: names/units stay server-side, and a missing mirror degrades to
 * `{syncedAt: null, items: []}` (the client keeps its fallback constants).
 */
export function GET() {
  const mirror = applyCatalogMirrorPrices()
  if (!mirror) return NextResponse.json({ syncedAt: null, items: [] })
  return NextResponse.json({
    syncedAt: mirror.syncedAt,
    items: mirror.items.map(({ code, salePriceByn }) => ({ code, salePriceByn })),
  })
}
