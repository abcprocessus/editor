import { type AnyNode, useScene } from '@pascal-app/core'
import type { ParticipantStart } from './group-transform-shared'

// POC (container modules): flush face snapping between whole modules during a
// group move. A "module" is a rectangle of walls stamped with a shared
// `metadata.moduleId` (see the app's module factory). When the moving set is
// exactly one module's walls and one of its footprint faces comes within the
// pull distance of another module's parallel face, the drag delta is adjusted
// so the faces land flush — face-to-face contact, no gap, no overlap — and the
// perpendicular edges align when they are already close. All three group-move
// sessions (3D drag, 2D drag, pick-up) route their delta through this resolver.

/** Pull distance (m) within which a module face snaps flush to a neighbour's. */
const MODULE_FACE_SNAP_THRESHOLD_M = 0.4

const DEFAULT_WALL_THICKNESS = 0.1

type Rect = { minX: number; minZ: number; maxX: number; maxZ: number }

function moduleIdOf(node: AnyNode | undefined): string | null {
  if (node?.type !== 'wall') return null
  const metadata = node.metadata
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const id = (metadata as Record<string, unknown>).moduleId
  return typeof id === 'string' && id.length > 0 ? id : null
}

function growRect(
  rect: Rect | null,
  start: readonly [number, number],
  end: readonly [number, number],
  halfThickness: number,
): Rect {
  const minX = Math.min(start[0], end[0]) - halfThickness
  const maxX = Math.max(start[0], end[0]) + halfThickness
  const minZ = Math.min(start[1], end[1]) - halfThickness
  const maxZ = Math.max(start[1], end[1]) + halfThickness
  if (!rect) return { minX, minZ, maxX, maxZ }
  return {
    minX: Math.min(rect.minX, minX),
    minZ: Math.min(rect.minZ, minZ),
    maxX: Math.max(rect.maxX, maxX),
    maxZ: Math.max(rect.maxZ, maxZ),
  }
}

function wallHalfThickness(node: AnyNode): number {
  const thickness = (node as { thickness?: unknown }).thickness
  return (typeof thickness === 'number' ? thickness : DEFAULT_WALL_THICKNESS) / 2
}

/**
 * The single moduleId shared by EVERY moving wall, plus the module's rest
 * footprint (wall outer faces). Polygon participants (the module's adopted
 * room slab/ceiling) ride along without weighing in; any other participant —
 * a mixed selection — returns null and keeps generic move behavior.
 */
function movingModuleFootprint(
  starts: ParticipantStart[],
  nodes: Record<string, AnyNode | undefined>,
): { moduleId: string; rect: Rect } | null {
  let moduleId: string | null = null
  let rect: Rect | null = null
  for (const s of starts) {
    if (s.kind === 'polygon') continue
    if (s.kind !== 'endpoint') return null
    const node = nodes[s.id]
    const id = moduleIdOf(node)
    if (!id || (moduleId !== null && id !== moduleId)) return null
    moduleId = id
    rect = growRect(rect, s.start, s.end, wallHalfThickness(node as AnyNode))
  }
  return moduleId && rect ? { moduleId, rect } : null
}

/** Footprints of every OTHER module in the scene, one rect per moduleId. */
function otherModuleFootprints(
  nodes: Record<string, AnyNode | undefined>,
  movingModuleId: string,
): Rect[] {
  const byModule = new Map<string, Rect>()
  for (const node of Object.values(nodes)) {
    const id = moduleIdOf(node)
    if (!id || id === movingModuleId) continue
    const wall = node as AnyNode & { start: [number, number]; end: [number, number] }
    byModule.set(
      id,
      growRect(byModule.get(id) ?? null, wall.start, wall.end, wallHalfThickness(wall)),
    )
  }
  return Array.from(byModule.values())
}

type FaceSnap = { adjust: number; other: Rect }

function bestFaceSnap(current: FaceSnap | null, adjust: number, other: Rect): FaceSnap | null {
  if (Math.abs(adjust) > MODULE_FACE_SNAP_THRESHOLD_M) return current
  if (current && Math.abs(current.adjust) <= Math.abs(adjust)) return current
  return { adjust, other }
}

/** Smallest in-threshold edge-alignment shift, or 0 when none qualifies. */
function edgeAlignAdjust(movingMin: number, movingMax: number, otherMin: number, otherMax: number) {
  let best = 0
  for (const adjust of [otherMin - movingMin, otherMax - movingMax]) {
    if (Math.abs(adjust) > MODULE_FACE_SNAP_THRESHOLD_M) continue
    if (best === 0 || Math.abs(adjust) < Math.abs(best)) best = adjust
  }
  return best
}

/**
 * Adjust a group-move delta so a whole-module move snaps flush against
 * neighbouring modules. Reads rest geometry from the drag snapshots (scene
 * nodes hold rest positions mid-drag; live previews live in the overrides
 * store) and returns the delta unchanged whenever the gate doesn't apply.
 */
export function resolveModuleEdgeSnapDelta(
  starts: ParticipantStart[],
  dx: number,
  dz: number,
): [number, number] {
  const nodes = useScene.getState().nodes
  const moving = movingModuleFootprint(starts, nodes)
  if (!moving) return [dx, dz]
  const others = otherModuleFootprints(nodes, moving.moduleId)
  if (others.length === 0) return [dx, dz]

  const rect: Rect = {
    minX: moving.rect.minX + dx,
    maxX: moving.rect.maxX + dx,
    minZ: moving.rect.minZ + dz,
    maxZ: moving.rect.maxZ + dz,
  }

  // Face-to-face candidates: an X snap needs the Z projections to overlap
  // (and vice versa) so a module far off to the side isn't pulled sideways.
  let snapX: FaceSnap | null = null
  let snapZ: FaceSnap | null = null
  for (const other of others) {
    const zOverlap = rect.minZ < other.maxZ && rect.maxZ > other.minZ
    const xOverlap = rect.minX < other.maxX && rect.maxX > other.minX
    if (zOverlap) {
      snapX = bestFaceSnap(snapX, other.minX - rect.maxX, other)
      snapX = bestFaceSnap(snapX, other.maxX - rect.minX, other)
    }
    if (xOverlap) {
      snapZ = bestFaceSnap(snapZ, other.minZ - rect.maxZ, other)
      snapZ = bestFaceSnap(snapZ, other.maxZ - rect.minZ, other)
    }
  }

  // Axis alignment layered on the face snap: once flush in one axis, line the
  // perpendicular edges up with the touched module when they're nearly even.
  let adjX = snapX?.adjust ?? 0
  let adjZ = snapZ?.adjust ?? 0
  if (snapX && !snapZ) {
    adjZ = edgeAlignAdjust(rect.minZ, rect.maxZ, snapX.other.minZ, snapX.other.maxZ)
  } else if (snapZ && !snapX) {
    adjX = edgeAlignAdjust(rect.minX, rect.maxX, snapZ.other.minX, snapZ.other.maxX)
  }

  return [dx + adjX, dz + adjZ]
}
