import { NextResponse } from 'next/server'
import { findOffer } from '@/lib/offer-inbox'
import { guardStaffApi } from '@/lib/staff-auth'
import { handoffOffer } from '@/lib/stroypilot-connector'

export const dynamic = 'force-dynamic'

/** Offer ids are server-generated UUIDs — anything else is a bad path, not a lookup. */
const OFFER_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * `POST /api/offers/{id}/handoff` — push the offer into the StroyPilot CRM.
 * 201 {already:false, receipt} on the first push; 409 {already:true, receipt}
 * on every repeat (idempotency via offers/handoffs.jsonl); 502 when the CRM
 * is unreachable or rejects the flow.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const guard = guardStaffApi(request)
  if (guard) return guard
  const { id } = await context.params
  if (!OFFER_ID_RE.test(id)) return NextResponse.json({ error: 'not_found' }, { status: 404 })
  const offer = await findOffer(id)
  if (!offer) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  try {
    const result = await handoffOffer(offer)
    return NextResponse.json(result, { status: result.already ? 409 : 201 })
  } catch (error) {
    console.error('[handoff] не удалось передать заявку в CRM', error)
    return NextResponse.json(
      {
        error: 'handoff_failed',
        details: error instanceof Error ? error.message : 'неизвестная ошибка',
      },
      { status: 502 },
    )
  }
}
