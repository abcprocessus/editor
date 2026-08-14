import { findOffer } from '@/lib/offer-inbox'
import { buildOfferSpec, offerSpecCsv } from '@/lib/offer-spec'
import { guardStaffApi } from '@/lib/staff-auth'

export const dynamic = 'force-dynamic'

/** Offer ids are server-generated UUIDs — anything else is a bad path, not a lookup. */
const OFFER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The offer's specification as an Excel-friendly CSV (UTF-8 BOM, `;` separator). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = guardStaffApi(request)
  if (guard) return guard
  const { id } = await context.params
  if (!OFFER_ID_RE.test(id)) return new Response('Not found', { status: 404 })
  const offer = await findOffer(id)
  if (!offer) return new Response('Not found', { status: 404 })
  const csv = offerSpecCsv(offer, buildOfferSpec(offer.config, offer.priceByn))
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="spec-${id.slice(0, 8)}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
