/**
 * POC catalog — per-size module prices and the starter "base models" the
 * client chooser offers on an empty scene. Pure data, no store access.
 */

export type ModuleSizeId = 'module_6x3' | 'module_20ft' | 'module_40ft'

/** POC pricing for non-module items (BYN) — pure data, shared with the offers API. */
export const POC_PRICES_BYN = {
  window: 450,
} as const

/** Per-size module prices (BYN) — a 40ft container is not a 6×3 bay. */
export const MODULE_PRICES_BYN: Record<ModuleSizeId, number> = {
  module_6x3: 9800,
  module_20ft: 9200,
  module_40ft: 17800,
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
const FALLBACK_BYN_PER_M2 = Math.round(MODULE_PRICES_BYN.module_6x3 / (6 * 3))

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
  if (sizeId) return MODULE_PRICES_BYN[sizeId]
  return Math.round(widthM * lengthM * FALLBACK_BYN_PER_M2)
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
  priceFromByn: number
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
    priceFromByn: modules.reduce(
      (sum, module) => sum + modulePriceByn(module.size[0], module.size[1]),
      0,
    ),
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
