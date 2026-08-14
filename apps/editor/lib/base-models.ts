/**
 * POC catalog — per-size module prices and the starter "base models" the
 * client chooser offers on an empty scene. Pure data, no store access.
 *
 * Prices come from the StroyPilot catalog mirror via `catalog-prices` (with
 * the original POC constants as fallback), so everything here reads them
 * through functions/getters instead of baked-in numbers.
 */

import { type CatalogPriceCode, catalogPriceByn } from './catalog-prices'

export type ModuleSizeId = 'module_6x3' | 'module_20ft' | 'module_40ft'

/** StroyPilot catalog code for each module typоразмер. */
export const MODULE_SIZE_CODES: Record<ModuleSizeId, CatalogPriceCode> = {
  module_6x3: 'МОД-К-63',
  module_20ft: 'МОД-К-20',
  module_40ft: 'МОД-К-40',
}

/** Current price of one window (BYN) — mirror code ОКН-ДВ-1510. */
export function windowPriceByn(): number {
  return catalogPriceByn('ОКН-ДВ-1510')
}

/** Current per-size module price (BYN) — a 40ft container is not a 6×3 bay. */
export function moduleSizePriceByn(sizeId: ModuleSizeId): number {
  return catalogPriceByn(MODULE_SIZE_CODES[sizeId])
}

const MODULE_SIZES: { id: ModuleSizeId; width: number; length: number }[] = [
  { id: 'module_6x3', width: 6, length: 3 },
  { id: 'module_20ft', width: 6, length: 2.4 },
  { id: 'module_40ft', width: 12, length: 2.4 },
]

/** Footprint match slack — wall centerline rects come back rounded to 1 cm. */
const SIZE_EPS = 0.05

/**
 * Technical mode can stamp modules of any footprint; unknown sizes fall back
 * to the base module's per-m² rate so the total never silently drops them.
 */
function fallbackBynPerM2(): number {
  return Math.round(moduleSizePriceByn('module_6x3') / (6 * 3))
}

/** Catalog size id for a plan footprint, orientation-agnostic; null = non-standard. */
export function moduleSizeIdFor(widthM: number, lengthM: number): ModuleSizeId | null {
  const long = Math.max(widthM, lengthM)
  const short = Math.min(widthM, lengthM)
  for (const size of MODULE_SIZES) {
    const sizeLong = Math.max(size.width, size.length)
    const sizeShort = Math.min(size.width, size.length)
    if (Math.abs(long - sizeLong) <= SIZE_EPS && Math.abs(short - sizeShort) <= SIZE_EPS) {
      return size.id
    }
  }
  return null
}

/** Price of one module by its plan footprint, orientation-agnostic. */
export function modulePriceByn(widthM: number, lengthM: number): number {
  const sizeId = moduleSizeIdFor(widthM, lengthM)
  if (sizeId) return moduleSizePriceByn(sizeId)
  return Math.round(widthM * lengthM * fallbackBynPerM2())
}

export type BaseModelModule = {
  /** [width (X), length (Z)] in meters. */
  size: [number, number]
  /** Min-X/min-Z wall-centerline corner — the `insertModule` convention. */
  origin: [number, number]
}

export type BaseModel = {
  id: string
  title: string
  subtitle: string
  modules: BaseModelModule[]
  /** Live getter — recomputed from the price registry on every read. */
  readonly priceFromByn: number
  areaM2: number
}

function defineBaseModel(
  id: string,
  title: string,
  subtitle: string,
  modules: BaseModelModule[],
): BaseModel {
  return {
    id,
    title,
    subtitle,
    modules,
    // A getter, not a snapshot — mirror prices may be applied after module load.
    get priceFromByn() {
      return modules.reduce((sum, module) => sum + modulePriceByn(module.size[0], module.size[1]), 0)
    },
    areaM2:
      Math.round(modules.reduce((sum, module) => sum + module.size[0] * module.size[1], 0) * 10) /
      10,
  }
}

export const BASE_MODELS: BaseModel[] = [
  defineBaseModel('solo', 'Соло 18', '1 модуль · 18 м²', [{ size: [6, 3], origin: [-3, -1.5] }]),
  defineBaseModel('duo', 'Дуэт 36', '2 модуля · 36 м²', [
    { size: [6, 3], origin: [-3, -3] },
    { size: [6, 3], origin: [-3, 0] },
  ]),
  defineBaseModel('L36', 'Угловой 54', '3 модуля · 54 м²', [
    { size: [6, 3], origin: [-6, -3] },
    { size: [6, 3], origin: [-6, 0] },
    { size: [6, 3], origin: [0, 0] },
  ]),
]
