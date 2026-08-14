/**
 * POC equipment packages («Комплектация») — pure data, no store access.
 * The package price is a per-m² surcharge on top of the module + window
 * total, so it scales with the configured footprint.
 *
 * Per-m² rates are live getters over the StroyPilot catalog mirror
 * (`catalog-prices`): КМП-WBOX for WhiteBox, КМП-КЛЮЧ for «Под ключ»,
 * with the original POC constants as fallback.
 */

import { catalogPriceByn } from './catalog-prices'

export type EquipmentPackageId = 'shell' | 'whitebox' | 'turnkey'

export type EquipmentPackage = {
  id: EquipmentPackageId
  title: string
  readonly pricePerM2: number
  description: string
}

export const EQUIPMENT_PACKAGES: EquipmentPackage[] = [
  {
    id: 'shell',
    title: 'Shell (короб)',
    // The shell IS the base price — never a catalog surcharge.
    pricePerM2: 0,
    description: 'Утеплённый корпус: стены, кровля, окна и двери по вашей конфигурации.',
  },
  {
    id: 'whitebox',
    title: 'WhiteBox',
    get pricePerM2() {
      return catalogPriceByn('КМП-WBOX')
    },
    description: 'Короб + инженерия: электрика, отопление, разводка воды, стены под чистовую.',
  },
  {
    id: 'turnkey',
    title: 'Под ключ',
    get pricePerM2() {
      return catalogPriceByn('КМП-КЛЮЧ')
    },
    description: 'Полная отделка: чистовые полы и стены, санузел, кухня, освещение.',
  },
]

export const DEFAULT_EQUIPMENT_PACKAGE: EquipmentPackageId = 'shell'

export function isEquipmentPackageId(value: unknown): value is EquipmentPackageId {
  return typeof value === 'string' && EQUIPMENT_PACKAGES.some((pkg) => pkg.id === value)
}

export function equipmentPackageById(id: string | null | undefined): EquipmentPackage {
  return EQUIPMENT_PACKAGES.find((pkg) => pkg.id === id) ?? EQUIPMENT_PACKAGES[0]!
}
