import { type AnyNode, type AnyNodeId, useScene, type WallNode, WindowNode } from '@pascal-app/core'
import { modulePriceByn } from './base-models'
import {
  DEFAULT_EQUIPMENT_PACKAGE,
  type EquipmentPackageId,
  equipmentPackageById,
  isEquipmentPackageId,
} from './equipment-packages'
import {
  insertModule,
  MODULE_ADOPTION_EPS,
  type PlanRect,
  polygonBounds,
  rectContains,
} from './module-factory'

/**
 * POC pricing for non-module items (BYN). Module prices are per-size —
 * see `MODULE_PRICES_BYN` / `modulePriceByn` in `base-models.ts`.
 */
export const POC_PRICES_BYN = {
  window: 450,
} as const

/**
 * Sill height (meters, floor → window BOTTOM) for windows re-created from a
 * config. The config schema carries no Y, so import lands every window at the
 * editor's default sill — matches the window tool's floor-click default.
 */
const IMPORT_SILL_M = 0.5

export type PocWallSide = 'north' | 'south' | 'east' | 'west'

export type PocConfig = {
  schemaVersion: 'poc-1'
  /** Equipment package («Комплектация»). Optional — older files predate it. */
  package?: EquipmentPackageId
  modules: {
    id: string
    origin: [number, number]
    rotationDeg: number
    /** Plan footprint (m). Optional — files exported before poc-1 gained sizes omit them. */
    width?: number
    /** Plan footprint (m). Optional — files exported before poc-1 gained sizes omit them. */
    length?: number
  }[]
  openings: {
    moduleId: string
    wall: PocWallSide
    type: 'window'
    width: number
    height: number
    /** Window CENTER offset from the host wall's start, wall-local meters. */
    positionX: number
  }[]
}

function moduleIdOf(node: AnyNode | undefined): string | null {
  if (node?.type !== 'wall') return null
  const metadata = node.metadata
  const moduleId =
    metadata && typeof metadata === 'object' && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>).moduleId
      : undefined
  return typeof moduleId === 'string' && moduleId.length > 0 ? moduleId : null
}

function groupModuleWalls(nodes: Record<AnyNodeId, AnyNode>): Map<string, WallNode[]> {
  const byModule = new Map<string, WallNode[]>()
  for (const node of Object.values(nodes)) {
    const moduleId = moduleIdOf(node)
    if (!moduleId) continue
    const walls = byModule.get(moduleId) ?? []
    walls.push(node as WallNode)
    byModule.set(moduleId, walls)
  }
  return byModule
}

/**
 * Side-of-module for each wall, from the wall midpoint relative to the
 * footprint center: -Z = north, +Z = south, +X = east, -X = west. The SAME
 * mapping runs on export and on import, so `wall: 'north'` round-trips to the
 * matching wall of the re-created module regardless of wall creation order.
 */
export function classifyModuleWallSides(walls: WallNode[]): Map<string, PocWallSide> {
  let minX = Number.POSITIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY
  for (const wall of walls) {
    for (const [x, z] of [wall.start, wall.end]) {
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minZ = Math.min(minZ, z)
      maxZ = Math.max(maxZ, z)
    }
  }
  const centerX = (minX + maxX) / 2
  const centerZ = (minZ + maxZ) / 2
  const sides = new Map<string, PocWallSide>()
  for (const wall of walls) {
    const midX = (wall.start[0] + wall.end[0]) / 2 - centerX
    const midZ = (wall.start[1] + wall.end[1]) / 2 - centerZ
    const side: PocWallSide =
      Math.abs(midX) > Math.abs(midZ) ? (midX > 0 ? 'east' : 'west') : midZ > 0 ? 'south' : 'north'
    sides.set(wall.id, side)
  }
  return sides
}

/** Windows hosted on module walls, with their module id. */
export function listModuleWindows(
  nodes: Record<AnyNodeId, AnyNode>,
): { window: WindowNode; wall: WallNode; moduleId: string }[] {
  const result: { window: WindowNode; wall: WallNode; moduleId: string }[] = []
  for (const node of Object.values(nodes)) {
    if (node?.type !== 'window') continue
    // The window tool parks an `isTransient` draft on the wall while the user
    // aims — not a real window yet, keep it out of counts and exports.
    const metadata = node.metadata
    if (
      metadata &&
      typeof metadata === 'object' &&
      !Array.isArray(metadata) &&
      (metadata as Record<string, unknown>).isTransient
    ) {
      continue
    }
    const wall = node.parentId ? nodes[node.parentId as AnyNodeId] : undefined
    const moduleId = moduleIdOf(wall)
    if (!moduleId) continue
    result.push({ window: node as WindowNode, wall: wall as WallNode, moduleId })
  }
  return result
}

/**
 * The equipment package the module walls agree on. The persisted `SceneGraph`
 * has no scene-level metadata slot, so the selection is stamped on every
 * module wall's `metadata.clientOptions.package` — any surviving module wall
 * carries it across reloads and module removal.
 */
export function currentEquipmentPackageId(nodes: Record<AnyNodeId, AnyNode>): EquipmentPackageId {
  for (const node of Object.values(nodes)) {
    if (!moduleIdOf(node)) continue
    const metadata = node.metadata as Record<string, unknown>
    const clientOptions = metadata.clientOptions
    if (!clientOptions || typeof clientOptions !== 'object' || Array.isArray(clientOptions)) {
      continue
    }
    const packageId = (clientOptions as Record<string, unknown>).package
    if (isEquipmentPackageId(packageId)) return packageId
  }
  return DEFAULT_EQUIPMENT_PACKAGE
}

/**
 * Stamp the package onto the given walls' `metadata.clientOptions`, merging
 * with whatever else the metadata carries (`moduleId` in particular).
 */
export function stampEquipmentPackageOnWalls(
  wallIds: readonly AnyNodeId[],
  packageId: EquipmentPackageId,
): void {
  const nodes = useScene.getState().nodes
  const updates = wallIds
    .map((id) => nodes[id])
    .filter((node): node is WallNode => node?.type === 'wall')
    .map((wall) => {
      const metadata = (wall.metadata ?? {}) as Record<string, unknown>
      const previous = metadata.clientOptions
      const clientOptions =
        previous && typeof previous === 'object' && !Array.isArray(previous)
          ? { ...(previous as Record<string, unknown>), package: packageId }
          : { package: packageId }
      return {
        id: wall.id as AnyNodeId,
        data: { metadata: { ...metadata, clientOptions } } as Partial<AnyNode>,
      }
    })
  if (updates.length > 0) useScene.getState().updateNodes(updates)
}

export function pocStats(nodes: Record<AnyNodeId, AnyNode>): {
  modules: number
  windows: number
  areaM2: number
  packageId: EquipmentPackageId
  priceByn: number
} {
  const modules = listPocModules(nodes)
  const windows = listModuleWindows(nodes).length
  const modulesPriceByn = modules.reduce(
    (sum, module) => sum + modulePriceByn(module.widthM, module.lengthM),
    0,
  )
  const areaM2 = Math.round(modules.reduce((sum, module) => sum + module.areaM2, 0) * 10) / 10
  const packageId = currentEquipmentPackageId(nodes)
  const packagePriceByn = Math.round(equipmentPackageById(packageId).pricePerM2 * areaM2)
  return {
    modules: modules.length,
    windows,
    areaM2,
    packageId,
    priceByn: modulesPriceByn + windows * POC_PRICES_BYN.window + packagePriceByn,
  }
}

export type PocModuleInfo = {
  id: string
  wallIds: AnyNodeId[]
  /** Wall-centerline footprint rect (plan meters). */
  rect: PlanRect
  widthM: number
  lengthM: number
  areaM2: number
}

/**
 * Modules in the scene, as wall-centerline footprints. Sorted by plan
 * position (minX, then minZ) so the list is stable across store updates —
 * node insertion order is not meaningful after undo/redo or config import.
 */
export function listPocModules(nodes: Record<AnyNodeId, AnyNode>): PocModuleInfo[] {
  const result: PocModuleInfo[] = []
  for (const [moduleId, walls] of groupModuleWalls(nodes)) {
    let minX = Number.POSITIVE_INFINITY
    let minZ = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxZ = Number.NEGATIVE_INFINITY
    for (const wall of walls) {
      for (const [x, z] of [wall.start, wall.end]) {
        minX = Math.min(minX, x)
        maxX = Math.max(maxX, x)
        minZ = Math.min(minZ, z)
        maxZ = Math.max(maxZ, z)
      }
    }
    if (!Number.isFinite(minX)) continue
    const widthM = Math.round((maxX - minX) * 100) / 100
    const lengthM = Math.round((maxZ - minZ) * 100) / 100
    result.push({
      id: moduleId,
      wallIds: walls.map((wall) => wall.id as AnyNodeId),
      rect: { minX, minZ, maxX, maxZ },
      widthM,
      lengthM,
      areaM2: Math.round(widthM * lengthM * 10) / 10,
    })
  }
  result.sort((a, b) => a.rect.minX - b.rect.minX || a.rect.minZ - b.rect.minZ)
  return result
}

/**
 * Delete the given modules: every wall stamped with one of the module ids
 * (children — doors/windows — cascade) plus the auto-generated room
 * slab/ceiling. Deleting walls does NOT retire those polygon nodes, so any
 * polygon whose footprint sits inside a retired module's wall rect (with wall
 * thickness margin) is swept too — the same containment rule
 * `restoreModuleSessionGroups` uses for adoption.
 */
export function retirePocModules(moduleIds: readonly string[]): void {
  if (moduleIds.length === 0) return
  const retire = new Set(moduleIds)
  const scene = useScene.getState()
  const staleWalls = Object.values(scene.nodes).filter((node): node is WallNode => {
    const moduleId = moduleIdOf(node)
    return moduleId !== null && retire.has(moduleId)
  })
  const mergedRects = new Map<string, PlanRect>()
  for (const wall of staleWalls) {
    const moduleId = moduleIdOf(wall)
    if (!moduleId) continue
    const halfThickness = (wall.thickness ?? 0.1) / 2
    const rect: PlanRect = {
      minX: Math.min(wall.start[0], wall.end[0]) - halfThickness,
      maxX: Math.max(wall.start[0], wall.end[0]) + halfThickness,
      minZ: Math.min(wall.start[1], wall.end[1]) - halfThickness,
      maxZ: Math.max(wall.start[1], wall.end[1]) + halfThickness,
    }
    const merged = mergedRects.get(moduleId)
    mergedRects.set(
      moduleId,
      merged
        ? {
            minX: Math.min(merged.minX, rect.minX),
            maxX: Math.max(merged.maxX, rect.maxX),
            minZ: Math.min(merged.minZ, rect.minZ),
            maxZ: Math.max(merged.maxZ, rect.maxZ),
          }
        : rect,
    )
  }
  const stalePolygonIds = Object.values(scene.nodes)
    .filter((node) => {
      if (!node || node.type === 'wall') return false
      const bounds = polygonBounds(node)
      if (!bounds) return false
      return [...mergedRects.values()].some((rect) =>
        rectContains(rect, bounds, MODULE_ADOPTION_EPS),
      )
    })
    .map((node) => node.id as AnyNodeId)
  const staleIds = [...staleWalls.map((wall) => wall.id as AnyNodeId), ...stalePolygonIds]
  if (staleIds.length > 0) scene.deleteNodes(staleIds)
}

/**
 * Serialize the current scene's modules + module windows. `origin` is the
 * min-X/min-Z wall-centerline corner (the same convention `insertModule`
 * accepts back). Modules are always axis-aligned rectangles in this POC, so
 * `rotationDeg` is emitted as 0.
 */
export function derivePocConfig(nodes: Record<AnyNodeId, AnyNode>): PocConfig {
  const modules: PocConfig['modules'] = []
  const openings: PocConfig['openings'] = []
  const byModule = groupModuleWalls(nodes)

  for (const [moduleId, walls] of byModule) {
    let minX = Number.POSITIVE_INFINITY
    let minZ = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxZ = Number.NEGATIVE_INFINITY
    for (const wall of walls) {
      for (const [x, z] of [wall.start, wall.end]) {
        minX = Math.min(minX, x)
        minZ = Math.min(minZ, z)
        maxX = Math.max(maxX, x)
        maxZ = Math.max(maxZ, z)
      }
    }
    modules.push({
      id: moduleId,
      origin: [Math.round(minX * 1000) / 1000, Math.round(minZ * 1000) / 1000],
      rotationDeg: 0,
      // Same 1 cm rounding as `listPocModules`, so a server recomputing the
      // price from these sizes lands on the exact number the client showed.
      width: Math.round((maxX - minX) * 100) / 100,
      length: Math.round((maxZ - minZ) * 100) / 100,
    })
  }

  const sidesByModule = new Map<string, Map<string, PocWallSide>>()
  for (const [moduleId, walls] of byModule) {
    sidesByModule.set(moduleId, classifyModuleWallSides(walls))
  }
  for (const { window: win, wall, moduleId } of listModuleWindows(nodes)) {
    const side = sidesByModule.get(moduleId)?.get(wall.id)
    if (!side) continue
    openings.push({
      moduleId,
      wall: side,
      type: 'window',
      width: Math.round(win.width * 1000) / 1000,
      height: Math.round(win.height * 1000) / 1000,
      positionX: Math.round(win.position[0] * 1000) / 1000,
    })
  }

  return {
    schemaVersion: 'poc-1',
    package: currentEquipmentPackageId(nodes),
    modules,
    openings,
  }
}

/**
 * Replace the scene's modules with the configuration: deletes every wall
 * stamped with a `metadata.moduleId` (children — doors/windows — cascade, and
 * space detection retires the auto slab/ceiling), then re-creates each module
 * via `insertModule` at its exported origin and re-attaches its windows.
 * Re-created modules get FRESH module ids; the config `id` only links
 * openings to their module within the file.
 */
export function applyPocConfig(config: PocConfig): { modules: number; windows: number } {
  if (config.schemaVersion !== 'poc-1') {
    throw new Error(`Unsupported schemaVersion: ${String(config.schemaVersion)}`)
  }

  // Retire every existing module (walls + adopted slab/ceiling) before
  // re-creating the configuration's modules.
  retirePocModules([...groupModuleWalls(useScene.getState().nodes).keys()])

  let createdModules = 0
  let createdWindows = 0
  const createdWallIds: AnyNodeId[] = []
  for (const moduleConfig of config.modules) {
    // Sizes are optional (older files) — omit them together so `insertModule`
    // falls back to its default footprint rather than a mixed one.
    const wallIds = insertModule({
      origin: moduleConfig.origin,
      ...(moduleConfig.width !== undefined && moduleConfig.length !== undefined
        ? { width: moduleConfig.width, length: moduleConfig.length }
        : {}),
    })
    if (!wallIds || wallIds.length === 0) continue
    createdModules += 1
    createdWallIds.push(...wallIds)

    const nodes = useScene.getState().nodes
    const walls = wallIds
      .map((id) => nodes[id])
      .filter((node): node is WallNode => node?.type === 'wall')
    const sides = classifyModuleWallSides(walls)
    const wallBySide = new Map<PocWallSide, WallNode>()
    for (const wall of walls) {
      const side = sides.get(wall.id)
      if (side) wallBySide.set(side, wall)
    }

    for (const opening of config.openings) {
      if (opening.moduleId !== moduleConfig.id || opening.type !== 'window') continue
      const wall = wallBySide.get(opening.wall)
      if (!wall) continue
      const windowNode = WindowNode.parse({
        position: [opening.positionX, IMPORT_SILL_M + opening.height / 2, 0],
        side: 'front',
        wallId: wall.id,
        parentId: wall.id,
        width: opening.width,
        height: opening.height,
      })
      const state = useScene.getState()
      state.createNode(windowNode, wall.id as AnyNodeId)
      state.dirtyNodes.add(windowNode.id as AnyNodeId)
      state.dirtyNodes.add(wall.id as AnyNodeId)
      createdWindows += 1
    }
  }
  if (isEquipmentPackageId(config.package)) {
    stampEquipmentPackageOnWalls(createdWallIds, config.package)
  }
  return { modules: createdModules, windows: createdWindows }
}

// POC debug handle — lets scripted E2E checks drive export/import without the
// browser file dialog. Dev-only; stripped from production bundles.
if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  ;(window as unknown as Record<string, unknown>).__pocConfig = {
    derive: () => derivePocConfig(useScene.getState().nodes),
    apply: applyPocConfig,
    stats: () => pocStats(useScene.getState().nodes),
  }
}
