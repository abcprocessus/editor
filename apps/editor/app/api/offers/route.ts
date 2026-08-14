import { randomUUID } from 'node:crypto'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { CONTACT_CHANNELS } from '@/lib/offer-contact'
import { kpPdfPath, offersDir, renderOfferKpPdf } from '@/lib/offer-kp'
import { createKpAccessToken } from '@/lib/staff-auth'

export const dynamic = 'force-dynamic'

const offerSchema = z.object({
  contact: z.object({
    name: z.string().trim().min(2).max(200),
    phone: z.string().trim().min(7).max(50),
    email: z.email().trim().max(200).optional(),
    city: z.string().trim().min(1).max(120).optional(),
    channel: z.enum(CONTACT_CHANNELS).optional(),
    comment: z.string().trim().max(500).optional(),
  }),
  // The config is stored verbatim for the manager; the envelope enforced here
  // is what makes an offer actionable AND priceable server-side (the KP PDF
  // recomputes the total from module sizes and openings).
  config: z.looseObject({
    schemaVersion: z.literal('poc-1'),
    package: z.string().optional(),
    modules: z
      .array(
        z.looseObject({
          id: z.string(),
          width: z.number().positive().max(100).optional(),
          length: z.number().positive().max(100).optional(),
        }),
      )
      .min(1),
    openings: z
      .array(
        z.looseObject({
          moduleId: z.string(),
          wall: z.enum(['north', 'south', 'east', 'west']),
          type: z.literal('window'),
          width: z.number().positive(),
          height: z.number().positive(),
          positionX: z.number(),
        }),
      )
      .default([]),
  }),
  priceByn: z.number().finite().nonnegative(),
})

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json(
      { error: 'invalid_request', details: 'body must be valid JSON' },
      { status: 400 },
    )
  }

  const parsed = offerSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid_request', details: parsed.error.issues },
      { status: 400 },
    )
  }

  const record = {
    id: randomUUID(),
    receivedAt: new Date().toISOString(),
    contact: parsed.data.contact,
    config: parsed.data.config,
    priceByn: parsed.data.priceByn,
  }

  const dir = offersDir()
  await mkdir(dir, { recursive: true })
  await appendFile(path.join(dir, 'offers.jsonl'), `${JSON.stringify(record)}\n`, 'utf8')

  // The KP is a nicety on top of the stored lead — a PDF failure must never
  // turn a captured offer into a client-side error (and a JSON re-download).
  let kpUrl: string | null = null
  try {
    const pdf = await renderOfferKpPdf({
      id: record.id,
      receivedAt: record.receivedAt,
      contact: record.contact,
      config: parsed.data.config,
      clientPriceByn: record.priceByn,
    })
    await writeFile(kpPdfPath(record.id), pdf)
    // When the staff gate is active the client still gets their own KP via a
    // per-offer token; with the gate open (dev) the bare URL works as before.
    const kpToken = createKpAccessToken(record.id)
    kpUrl = `/api/offers/${record.id}/kp${kpToken ? `?token=${kpToken}` : ''}`
  } catch (error) {
    console.error('[offers] KP PDF generation failed', error)
  }

  return NextResponse.json(
    { ok: true, id: record.id, ...(kpUrl ? { kpUrl } : {}) },
    { status: 201 },
  )
}
