import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { kpPdfPath } from '@/lib/offer-kp'

export const dynamic = 'force-dynamic'

/** Offer ids are server-generated UUIDs — anything else is a bad path, not a lookup. */
const OFFER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  if (!OFFER_ID_RE.test(id)) return new Response('Not found', { status: 404 })
  const filePath = kpPdfPath(id)
  if (!existsSync(filePath)) return new Response('Not found', { status: 404 })
  const pdf = await readFile(filePath)
  return new Response(new Uint8Array(pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="kp-${id.slice(0, 8)}.pdf"`,
      'Cache-Control': 'no-store',
    },
  })
}
