/**
 * POC equipment packages («Комплектация») — pure data, no store access.
 * The package price is a per-m² surcharge on top of the module + window
 * total, so it scales with the configured footprint.
 */

export type EquipmentPackageId = 'shell' | 'whitebox' | 'turnkey'

export type EquipmentPackage = {
  id: EquipmentPackageId
  title: string
  pricePerM2: number
  description: string
}

export const EQUIPMENT_PACKAGES: EquipmentPackage[] = [
  {
    id: 'shell',
    title: 'Shell (короб)',
    pricePerM2: 0,
    description: 'Утеплённый корпус: стены, кровля, окна и двери по вашей конфигурации.',
  },
  {
    id: 'whitebox',
    title: 'WhiteBox',
    pricePerM2: 350,
    description: 'Короб + инженерия: электрика, отопление, разводка воды, стены под чистовую.',
  },
  {
    id: 'turnkey',
    title: 'Под ключ',
    pricePerM2: 780,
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
