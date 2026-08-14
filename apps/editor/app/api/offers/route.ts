import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { appendFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { NextResponse } from 'next/server'
import { z } from 'zod'

export const dynamic = 'force-dynamic'

const offerSchema = z.object({
  contact: z.object({
    name: z.string().trim().min(2).max(200),
    phone: z.string().trim().min(7).max(50),
  }),
  // The config is stored verbatim for the manager; only the envelope that
  // makes an offer actionable is enforced here.
  config: z.looseObject({
    schemaVersion: z.literal('poc-1'),
    modules: z.array(z.unknown()).min(1),
  }),
  priceByn: z.number().finite().nonnegative(),
})

/**
 * The offers inbox lives at the repo root (`<root>/offers/offers.jsonl`),
 * outside the app tree — it holds PII and must not end up in a build or in
 * git. `next dev` runs with cwd = `apps/editor`, so walk up to the workspace
 * root marker.
 */
function offersFilePath(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(path.join(dir, 'turbo.json'))) return path.join(dir, 'offers', 'offers.jsonl')
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return path.join(process.cwd(), 'offers', 'offers.jsonl')
}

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

  const filePath = offersFilePath()
  await mkdir(path.dirname(filePath), { recursive: true })
  await appendFile(filePath, `${JSON.stringify(record)}\n`, 'utf8')

  return NextResponse.json({ ok: true, id: record.id }, { status: 201 })
}
