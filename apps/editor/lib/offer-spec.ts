/**
 * Server-side «Спецификация» for a stored offer — the same line items the KP
 * PDF prices (modules by typоразмер, windows, equipment package), shaped as
 * rows for the `/staff` table and as a CSV for Excel.
 *
 * Server-only, pure data — depends on the pricing modules and `offer-kp`'s
 * recompute, never on the scene store.
 */

import { type ModuleSizeId, modulePriceByn, moduleSizeIdFor, windowPriceByn } from './base-models'
import { equipmentPackageById } from './equipment-packages'
import { CONTACT_CHANNEL_LABELS_RU } from './offer-contact'
import { formatOfferDateRu, type StoredOffer } from './offer-inbox'
import {
  formatByn,
  formatM,
  type OfferKpConfig,
  recomputeOfferPriceByn,
  WALL_SIDE_LABELS_RU,
} from './offer-kp'

const MODULE_SIZE_LABELS_RU: Record<ModuleSizeId, string> = {
  module_6x3: 'Базовый модуль',
  module_20ft: '20-футовый контейнер',
  module_40ft: '40-футовый контейнер',
}

export type OfferSpecRow = {
  section: 'Модуль' | 'Окно' | 'Комплектация'
  name: string
  details: string
  /** null — не поддаётся расчёту (модуль без размеров из старого конфига). */
  priceByn: number | null
}

export type OfferSpec = {
  rows: OfferSpecRow[]
  /** null — в конфиге есть модуль без размеров, площадь неизвестна. */
  areaM2: number | null
  totalByn: number
  /** false — итог взят из заявки клиента (пересчёт по составу невозможен). */
  recomputed: boolean
}

export function buildOfferSpec(config: OfferKpConfig, clientPriceByn: number): OfferSpec {
  const rows: OfferSpecRow[] = []
  const recomputedTotals = recomputeOfferPriceByn(config)

  config.modules.forEach((module, index) => {
    const { width, length } = module
    const hasSize = typeof width === 'number' && typeof length === 'number'
    if (!hasSize) {
      rows.push({
        section: 'Модуль',
        name: `Модуль ${index + 1}`,
        details: 'размеры не указаны (конфиг до poc-1 с размерами)',
        priceByn: null,
      })
      return
    }
    const sizeId = moduleSizeIdFor(width, length)
    const areaM2 = Math.round(width * length * 10) / 10
    rows.push({
      section: 'Модуль',
      name: `Модуль ${index + 1} — ${sizeId ? MODULE_SIZE_LABELS_RU[sizeId] : 'нестандартный'}`,
      details: `${formatM(width)} × ${formatM(length)} м · ${formatM(areaM2)} м²`,
      priceByn: modulePriceByn(width, length),
    })
  })

  const moduleIndexById = new Map(config.modules.map((module, index) => [module.id, index + 1]))
  config.openings.forEach((opening, index) => {
    if (opening.type !== 'window') return
    const moduleNo = moduleIndexById.get(opening.moduleId)
    rows.push({
      section: 'Окно',
      name: `Окно ${index + 1} — ${WALL_SIDE_LABELS_RU[opening.wall]}`,
      details: `${formatM(opening.width)} × ${formatM(opening.height)} м · модуль ${moduleNo ?? '—'} · позиция ${formatM(opening.positionX)} м`,
      priceByn: windowPriceByn(),
    })
  })

  const pkg = equipmentPackageById(config.package)
  rows.push({
    section: 'Комплектация',
    name: `«${pkg.title}»`,
    details:
      pkg.pricePerM2 === 0
        ? 'входит в базовую цену'
        : recomputedTotals
          ? `${pkg.pricePerM2} BYN/м² × ${formatM(recomputedTotals.areaM2)} м²`
          : `${pkg.pricePerM2} BYN/м² — площадь неизвестна`,
    priceByn: recomputedTotals ? Math.round(pkg.pricePerM2 * recomputedTotals.areaM2) : null,
  })

  return {
    rows,
    areaM2: recomputedTotals?.areaM2 ?? null,
    totalByn: recomputedTotals?.priceByn ?? clientPriceByn,
    recomputed: recomputedTotals !== null,
  }
}

const CSV_SEPARATOR = ';'

/** U+FEFF — Excel's UTF-8 marker, built from a code point to stay visible in diffs. */
const CSV_BOM = String.fromCharCode(0xfeff)

function csvField(value: string): string {
  return /[";\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}

/**
 * The spec as CSV — same rows as the `/staff` table. UTF-8 BOM so Excel
 * detects the encoding, `;` separator + comma decimals for the RU locale.
 */
export function offerSpecCsv(offer: StoredOffer, spec: OfferSpec): string {
  const lines: string[][] = [
    ['Заявка', offer.id.slice(0, 8)],
    ['Дата', formatOfferDateRu(offer.receivedAt)],
    ['Клиент', offer.contact.name],
  ]
  if (offer.contact.email) lines.push(['Email', offer.contact.email])
  if (offer.contact.city) lines.push(['Город', offer.contact.city])
  if (offer.contact.channel) {
    lines.push(['Способ связи', CONTACT_CHANNEL_LABELS_RU[offer.contact.channel]])
  }
  if (offer.contact.comment) lines.push(['Комментарий', offer.contact.comment])
  lines.push([], ['№', 'Раздел', 'Наименование', 'Характеристики', 'Цена, BYN'])
  spec.rows.forEach((row, index) => {
    lines.push([
      String(index + 1),
      row.section,
      row.name,
      row.details,
      row.priceByn === null ? '—' : String(row.priceByn),
    ])
  })
  if (spec.areaM2 !== null) {
    lines.push(['', '', '', 'Площадь, м²', String(spec.areaM2).replace('.', ',')])
  }
  lines.push(['', '', '', 'Итого, BYN', String(spec.totalByn)])
  if (!spec.recomputed) {
    lines.push([
      '',
      '',
      '',
      'Примечание',
      'итог из заявки клиента — пересчёт по составу невозможен',
    ])
  } else if (spec.totalByn !== offer.priceByn) {
    lines.push([
      '',
      '',
      '',
      'Примечание',
      `итог пересчитан по составу; в заявке было ${formatByn(offer.priceByn)} BYN`,
    ])
  }
  const csv = lines.map((line) => line.map(csvField).join(CSV_SEPARATOR)).join('\r\n')
  return `${CSV_BOM}${csv}\r\n`
}
