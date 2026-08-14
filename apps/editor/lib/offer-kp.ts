/**
 * Server-side «Коммерческое предложение» (KP) for a submitted offer — price
 * recompute from the config's module sizes + a RU-language PDF.
 *
 * Server-only: imported by the offers API routes. Deliberately depends only on
 * the pure-data pricing modules (`base-models`, `equipment-packages`) — never
 * on `poc-config`/`client-mode`, which pull in the scene store.
 *
 * PDF: pdfkit's standalone build (standard-font metrics inlined, no fs reads
 * from inside the bundle) + DejaVu Sans from `apps/editor/assets` for
 * Cyrillic. Fonts are bundled files, nothing is fetched at runtime.
 */

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import PDFDocument from 'pdfkit/js/pdfkit.standalone.js'
import { modulePriceByn, windowPriceByn } from './base-models'
import { applyCatalogMirrorPrices } from './catalog-mirror'
import { equipmentPackageById } from './equipment-packages'
import { CONTACT_CHANNEL_LABELS_RU, type ContactChannel } from './offer-contact'

/** Wire shape of a poc-1 offer config, as validated by the offers API. */
export type OfferKpConfig = {
  package?: string
  modules: { id: string; width?: number; length?: number }[]
  openings: {
    moduleId: string
    wall: 'north' | 'south' | 'east' | 'west'
    type: 'window'
    width: number
    height: number
    positionX: number
  }[]
}

export type OfferKpInput = {
  id: string
  receivedAt: string
  contact: {
    name: string
    phone: string
    email?: string
    city?: string
    channel?: ContactChannel
    comment?: string
  }
  config: OfferKpConfig
  /** Price the client submitted (shown in the configurator). */
  clientPriceByn: number
}

/**
 * The offers inbox lives at the repo root (`<root>/offers/`), outside the app
 * tree — it holds PII and must not end up in a build or in git. `next dev`
 * runs with cwd = `apps/editor`, so walk up to the workspace root marker.
 * Deployments without a workspace root set OFFERS_DIR to an absolute path.
 */
export function offersDir(): string {
  const configured = process.env.OFFERS_DIR
  if (configured) return path.resolve(configured)
  let dir = process.cwd()
  for (let i = 0; i < 6; i += 1) {
    if (existsSync(path.join(dir, 'turbo.json'))) return path.join(dir, 'offers')
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return path.join(process.cwd(), 'offers')
}

export function kpPdfPath(offerId: string): string {
  return path.join(offersDir(), `kp-${offerId}.pdf`)
}

/**
 * Recompute the offer total from the config alone — the same math as the
 * client's `pocStats` (per-size module prices, windows, per-m² package
 * surcharge), including its rounding steps, so an honest client's number
 * matches to the ruble. Returns null when any module lacks sizes (configs
 * exported before poc-1 carried them) — no independent price exists then.
 */
export function recomputeOfferPriceByn(
  config: OfferKpConfig,
): { priceByn: number; areaM2: number } | null {
  // Server-side pricing reads the catalog mirror directly (mtime-cached), so
  // a fresh `pull-catalog` run prices new offers without a server restart.
  applyCatalogMirrorPrices()
  let modulesPriceByn = 0
  let areaM2 = 0
  for (const module of config.modules) {
    const { width, length } = module
    if (typeof width !== 'number' || typeof length !== 'number' || width <= 0 || length <= 0) {
      return null
    }
    modulesPriceByn += modulePriceByn(width, length)
    areaM2 += Math.round(width * length * 10) / 10
  }
  areaM2 = Math.round(areaM2 * 10) / 10
  const windows = config.openings.filter((opening) => opening.type === 'window').length
  const packagePriceByn = Math.round(equipmentPackageById(config.package).pricePerM2 * areaM2)
  return {
    priceByn: modulesPriceByn + windows * windowPriceByn() + packagePriceByn,
    areaM2,
  }
}

export const WALL_SIDE_LABELS_RU: Record<OfferKpConfig['openings'][number]['wall'], string> = {
  north: 'север',
  south: 'юг',
  west: 'запад',
  east: 'восток',
}

/** "12345" → "12 345" with plain spaces — DejaVu has no narrow no-break space. */
export function formatByn(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
}

export function formatM(value: number): string {
  return String(Math.round(value * 100) / 100).replace('.', ',')
}

function assetPath(name: string): string {
  const local = path.join(process.cwd(), 'assets', name)
  if (existsSync(local)) return local
  return path.join(process.cwd(), 'apps', 'editor', 'assets', name)
}

const PAGE_LEFT = 50
const PAGE_RIGHT = 545 // A4 width 595pt − 50pt margin
const COL_DETAILS = 300
const COL_PRICE = 445

type Doc = InstanceType<typeof PDFDocument>

function tableRow(
  doc: Doc,
  name: string,
  details: string,
  price: string,
  options: { bold?: boolean } = {},
): void {
  const y = doc.y
  const font = options.bold ? 'kp-bold' : 'kp'
  doc.font(font).fontSize(9.5)
  doc.text(name, PAGE_LEFT, y, { width: COL_DETAILS - PAGE_LEFT - 10 })
  const nameBottom = doc.y
  doc.text(details, COL_DETAILS, y, { width: COL_PRICE - COL_DETAILS - 10 })
  const detailsBottom = doc.y
  doc.text(price, COL_PRICE, y, { width: PAGE_RIGHT - COL_PRICE, align: 'right' })
  doc.y = Math.max(nameBottom, detailsBottom, doc.y) + 4
  doc
    .moveTo(PAGE_LEFT, doc.y)
    .lineTo(PAGE_RIGHT, doc.y)
    .lineWidth(0.5)
    .strokeColor('#d9d9d9')
    .stroke()
  doc.fillColor('#000000')
  doc.y += 4
}

/** Render the KP as a one-page A4 PDF. Resolves to the finished file bytes. */
export async function renderOfferKpPdf(offer: OfferKpInput): Promise<Buffer> {
  const [regular, bold] = await Promise.all([
    readFile(assetPath('DejaVuSans.ttf')),
    readFile(assetPath('DejaVuSans-Bold.ttf')),
  ])

  const shortId = offer.id.slice(0, 8)
  const recomputed = recomputeOfferPriceByn(offer.config)
  const totalByn = recomputed?.priceByn ?? offer.clientPriceByn
  const adjusted = recomputed !== null && recomputed.priceByn !== offer.clientPriceByn

  const doc = new PDFDocument({
    size: 'A4',
    margin: 50,
    info: { Title: `Коммерческое предложение №${shortId}`, Author: 'Конфигуратор модульных домов' },
  })
  const chunks: Buffer[] = []
  doc.on('data', (chunk: Buffer) => chunks.push(chunk))
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })

  doc.registerFont('kp', regular)
  doc.registerFont('kp-bold', bold)

  // — Заголовок —
  doc.font('kp-bold').fontSize(16).text(`Коммерческое предложение №${shortId}`, PAGE_LEFT, 50)
  const date = new Date(offer.receivedAt)
  const dateText = Number.isNaN(date.getTime())
    ? offer.receivedAt
    : `${String(date.getDate()).padStart(2, '0')}.${String(date.getMonth() + 1).padStart(2, '0')}.${date.getFullYear()}`
  doc.font('kp').fontSize(10).fillColor('#555555').text(`от ${dateText}`)
  doc.fillColor('#000000').moveDown(1)

  // — Клиент —
  doc.font('kp-bold').fontSize(11).text('Клиент')
  doc.moveDown(0.3)
  doc.font('kp').fontSize(10).text(`Имя: ${offer.contact.name}`)
  doc.text(`Телефон: ${offer.contact.phone}`)
  if (offer.contact.email) doc.text(`Email: ${offer.contact.email}`)
  if (offer.contact.city) doc.text(`Город: ${offer.contact.city}`)
  if (offer.contact.channel) {
    doc.text(`Способ связи: ${CONTACT_CHANNEL_LABELS_RU[offer.contact.channel]}`)
  }
  if (offer.contact.comment) doc.text(`Комментарий: ${offer.contact.comment}`)
  doc.moveDown(1)

  // — Состав —
  doc.font('kp-bold').fontSize(11).text('Состав предложения')
  doc.moveDown(0.5)
  tableRow(doc, 'Наименование', 'Характеристики', 'Цена, BYN', { bold: true })

  offer.config.modules.forEach((module, index) => {
    const hasSize = typeof module.width === 'number' && typeof module.length === 'number'
    const sizeText = hasSize
      ? `${formatM(module.width as number)} × ${formatM(module.length as number)} м`
      : ''
    const areaText = hasSize
      ? ` · ${formatM(Math.round((module.width as number) * (module.length as number) * 10) / 10)} м²`
      : ''
    tableRow(
      doc,
      `Модуль ${index + 1}${sizeText ? ` — ${sizeText}` : ''}`,
      hasSize ? `габариты ${sizeText}${areaText}` : 'типоразмер по конфигурации',
      hasSize ? formatByn(modulePriceByn(module.width as number, module.length as number)) : '—',
    )
  })

  const moduleIndexById = new Map(
    offer.config.modules.map((module, index) => [module.id, index + 1]),
  )
  offer.config.openings.forEach((opening, index) => {
    const moduleNo = moduleIndexById.get(opening.moduleId)
    tableRow(
      doc,
      `Окно ${index + 1} — ${WALL_SIDE_LABELS_RU[opening.wall]}`,
      `${formatM(opening.width)} × ${formatM(opening.height)} м · модуль ${moduleNo ?? '—'} · позиция ${formatM(opening.positionX)} м`,
      formatByn(windowPriceByn()),
    )
  })

  const pkg = equipmentPackageById(offer.config.package)
  const pkgPriceByn = recomputed ? Math.round(pkg.pricePerM2 * recomputed.areaM2) : null
  tableRow(
    doc,
    `Комплектация «${pkg.title}»`,
    pkg.description,
    pkgPriceByn === null ? '—' : pkgPriceByn > 0 ? `+${formatByn(pkgPriceByn)}` : 'включено',
  )

  // — Итого —
  doc.moveDown(0.5)
  const totalLine = recomputed
    ? `Итого: ${formatByn(totalByn)} BYN · площадь ${formatM(recomputed.areaM2)} м²`
    : `Итого: ${formatByn(totalByn)} BYN`
  doc.font('kp-bold').fontSize(13).text(totalLine, PAGE_LEFT)
  if (adjusted) {
    doc
      .font('kp')
      .fontSize(9)
      .fillColor('#555555')
      .text(
        `уточнено: итог пересчитан по составу конфигурации (в заявке было ${formatByn(offer.clientPriceByn)} BYN)`,
      )
    doc.fillColor('#000000')
  }

  // — Дисклеймер —
  doc.moveDown(1.5)
  doc
    .font('kp')
    .fontSize(8.5)
    .fillColor('#777777')
    .text(
      'Предварительный расчёт, не является публичной офертой. Точная стоимость определяется после уточнения конфигурации с менеджером.',
      PAGE_LEFT,
      doc.y,
      { width: PAGE_RIGHT - PAGE_LEFT },
    )

  doc.end()
  return finished
}
