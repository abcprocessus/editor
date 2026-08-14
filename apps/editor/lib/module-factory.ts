import {
  type AnyNode,
  type AnyNodeId,
  generateId,
  runAsSingleSceneHistoryStep,
  useScene,
  type WallNode,
} from '@pascal-app/core'
import {
  createWallOnCurrentLevel,
  ensureSessionGroup,
  groupCurrentSelection,
  useViewer,
} from '@pascal-app/editor'

export type ModuleFactoryOptions = {
  /** Outer size along X, meters. */
  width?: number
  /** Outer size along Z, meters. */
  length?: number
  /** Wall height, meters. */
  height?: number
  /**
   * Explicit plan origin (the module's min-X/min-Z corner, wall centerlines).
   * Skips the free-spot search — config import re-creates modules exactly
   * where the exported scene had them.
   */
  origin?: [number, number]
}

const MODULE_DEFAULTS = { width: 6, length: 3, height: 2.5 } as const

/** Clearance kept between a new module and existing walls when searching for a free spot. */
const PLACEMENT_MARGIN = 0.75
/** Bail-out for the free-spot scan — beyond this we place at the last candidate anyway. */
const MAX_PLACEMENT_ATTEMPTS = 32

export type PlanRect = { minX: number; minZ: number; maxX: number; maxZ: number }

function rectsOverlap(a: PlanRect, b: PlanRect): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minZ < b.maxZ && a.maxZ > b.minZ
}

function levelWallRects(nodes: Record<AnyNodeId, AnyNode>, levelId: string): PlanRect[] {
  const level = nodes[levelId as AnyNodeId]
  if (level?.type !== 'level') return []
  const rects: PlanRect[] = []
  for (const childId of level.children) {
    const child = nodes[childId as AnyNodeId]
    if (child?.type !== 'wall') continue
    const halfThickness = (child.thickness ?? 0.1) / 2
    rects.push({
      minX: Math.min(child.start[0], child.end[0]) - halfThickness,
      maxX: Math.max(child.start[0], child.end[0]) + halfThickness,
      minZ: Math.min(child.start[1], child.end[1]) - halfThickness,
      maxZ: Math.max(child.start[1], child.end[1]) + halfThickness,
    })
  }
  return rects
}

/**
 * First free rectangle for a `width × length` footprint, starting centered on
 * the level origin and stepping +X until it clears every existing wall.
 */
function findFreeOrigin(
  nodes: Record<AnyNodeId, AnyNode>,
  levelId: string,
  width: number,
  length: number,
): [number, number] {
  const occupied = levelWallRects(nodes, levelId)
  let originX = -width / 2
  const originZ = -length / 2
  for (let attempt = 0; attempt < MAX_PLACEMENT_ATTEMPTS; attempt += 1) {
    const candidate: PlanRect = {
      minX: originX - PLACEMENT_MARGIN,
      maxX: originX + width + PLACEMENT_MARGIN,
      minZ: originZ - PLACEMENT_MARGIN,
      maxZ: originZ + length + PLACEMENT_MARGIN,
    }
    if (!occupied.some((rect) => rectsOverlap(rect, candidate))) break
    originX += width + PLACEMENT_MARGIN
  }
  return [originX, originZ]
}

function resolveActiveLevelId(): string | null {
  const viewer = useViewer.getState()
  if (viewer.selection.levelId) return viewer.selection.levelId
  // No active level (e.g. fresh scene before the user entered a building) —
  // fall back to the first level in the scene and make it the active one, the
  // same selection path tools place onto.
  const level = Object.values(useScene.getState().nodes).find((node) => node.type === 'level')
  if (!level) return null
  viewer.setSelection({ levelId: level.id })
  return level.id
}

/**
 * Insert a container building module — a closed rectangle of 4 connected
 * walls on the active level. The walls share exact corner endpoints, so the
 * existing wall systems miter them and space detection auto-generates the
 * floor slab + ceiling for the enclosed room, exactly as if the user had
 * drawn the loop with the wall tool. All 4 walls carry a shared
 * `metadata.moduleId` and are grouped as a session selection group, so a
 * click on any module wall selects (and group-moves) the whole module.
 *
 * Returns the created wall ids, or null when nothing was inserted.
 */
export function insertModule(options: ModuleFactoryOptions = {}): AnyNodeId[] | null {
  const { width, length, height } = { ...MODULE_DEFAULTS, ...options }
  const levelId = resolveActiveLevelId()
  if (!levelId) return null

  const moduleId = generateId('module')
  const [x, z] = options.origin ?? findFreeOrigin(useScene.getState().nodes, levelId, width, length)
  const corners: [number, number][] = [
    [x, z],
    [x + width, z],
    [x + width, z + length],
    [x, z + length],
  ]

  const wallIds = runAsSingleSceneHistoryStep(useScene, () => {
    const walls: WallNode[] = []
    for (let index = 0; index < corners.length; index += 1) {
      const wall = createWallOnCurrentLevel(corners[index]!, corners[(index + 1) % corners.length]!)
      if (wall) walls.push(wall)
    }
    if (walls.length === 0) return null
    useScene.getState().updateNodes(
      walls.map((wall) => ({
        id: wall.id,
        data: {
          height,
          metadata: {
            ...((wall.metadata ?? {}) as Record<string, unknown>),
            moduleId,
          },
        },
      })),
    )
    return walls.map((wall) => wall.id as AnyNodeId)
  })
  if (!wallIds || wallIds.length === 0) return null

  useViewer.getState().setSelection({ selectedIds: wallIds })
  if (wallIds.length > 1) groupCurrentSelection()
  return wallIds
}

/** Containment slack when matching a room slab/ceiling to a module footprint. */
export const MODULE_ADOPTION_EPS = 0.05

export function polygonBounds(node: AnyNode): PlanRect | null {
  const polygon = (node as { polygon?: unknown }).polygon
  if (!Array.isArray(polygon) || polygon.length < 3) return null
  let minX = Number.POSITIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY
  for (const point of polygon) {
    if (!Array.isArray(point) || typeof point[0] !== 'number' || typeof point[1] !== 'number') {
      return null
    }
    minX = Math.min(minX, point[0])
    maxX = Math.max(maxX, point[0])
    minZ = Math.min(minZ, point[1])
    maxZ = Math.max(maxZ, point[1])
  }
  return Number.isFinite(minX) ? { minX, minZ, maxX, maxZ } : null
}

export function rectContains(outer: PlanRect, inner: PlanRect, eps: number): boolean {
  return (
    inner.minX >= outer.minX - eps &&
    inner.maxX <= outer.maxX + eps &&
    inner.minZ >= outer.minZ - eps &&
    inner.maxZ <= outer.maxZ + eps
  )
}

/**
 * Rebuild module session groups from the persisted `metadata.moduleId` stamps.
 * Session groups are editor-only state (not saved with the scene), so after a
 * reload a click on a module wall would otherwise select just that wall.
 *
 * Also adopts each module's auto-generated room slab/ceiling (any polygon node
 * whose footprint sits inside the module's wall rect) into the group: group
 * moves pause space detection on commit, so a module whose group held only
 * walls would leave its floor and ceiling behind when moved.
 *
 * Idempotent — runs on every scene-nodes change; modules whose full member set
 * is already grouped (or grouped wider by the user) are left alone.
 */
export function restoreModuleSessionGroups(): void {
  const nodes = useScene.getState().nodes
  type ModuleBucket = { wallIds: AnyNodeId[]; rect: PlanRect | null }
  const byModule = new Map<string, ModuleBucket>()
  for (const node of Object.values(nodes)) {
    if (node?.type !== 'wall') continue
    const metadata = node.metadata
    const moduleId =
      metadata && typeof metadata === 'object' && !Array.isArray(metadata)
        ? (metadata as Record<string, unknown>).moduleId
        : undefined
    if (typeof moduleId !== 'string' || moduleId.length === 0) continue
    const bucket = byModule.get(moduleId) ?? { wallIds: [], rect: null }
    bucket.wallIds.push(node.id as AnyNodeId)
    const halfThickness = (node.thickness ?? 0.1) / 2
    const wallRect: PlanRect = {
      minX: Math.min(node.start[0], node.end[0]) - halfThickness,
      maxX: Math.max(node.start[0], node.end[0]) + halfThickness,
      minZ: Math.min(node.start[1], node.end[1]) - halfThickness,
      maxZ: Math.max(node.start[1], node.end[1]) + halfThickness,
    }
    bucket.rect = bucket.rect
      ? {
          minX: Math.min(bucket.rect.minX, wallRect.minX),
          maxX: Math.max(bucket.rect.maxX, wallRect.maxX),
          minZ: Math.min(bucket.rect.minZ, wallRect.minZ),
          maxZ: Math.max(bucket.rect.maxZ, wallRect.maxZ),
        }
      : wallRect
    byModule.set(moduleId, bucket)
  }
  if (byModule.size === 0) return

  const adoptedByModule = new Map<string, AnyNodeId[]>()
  for (const node of Object.values(nodes)) {
    if (!node || node.type === 'wall') continue
    const bounds = polygonBounds(node)
    if (!bounds) continue
    for (const [moduleId, bucket] of byModule) {
      if (!bucket.rect || !rectContains(bucket.rect, bounds, MODULE_ADOPTION_EPS)) continue
      const adopted = adoptedByModule.get(moduleId) ?? []
      adopted.push(node.id as AnyNodeId)
      adoptedByModule.set(moduleId, adopted)
      break
    }
  }

  for (const [moduleId, bucket] of byModule) {
    if (bucket.wallIds.length < 2) continue
    ensureSessionGroup([...bucket.wallIds, ...(adoptedByModule.get(moduleId) ?? [])])
  }
}
