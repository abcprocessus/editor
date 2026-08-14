/**
 * Isometric SVG previews for module compositions — the client chooser cards
 * and the offer summary. A pure, deterministic function of the modules array
 * (plan origin + size per module): each module becomes a 2.5D box in warm
 * grays with a terracotta roof edge. No external assets, no scene store.
 */

export type PreviewModule = {
  /** Min-X/min-Z plan corner, meters — the `BaseModelModule` convention. */
  origin: [number, number]
  /** [width (X), length (Z)] in meters. */
  size: [number, number]
}

const ISO_COS = 0.866
const ISO_SIN = 0.5
/** Visual box height in world units — squat reads better at card size than true 3 m. */
const BOX_HEIGHT = 2.1
const PADDING = 0.55

const TOP_FILL = '#ede8e2'
const FRONT_FILL = '#d9d2c9'
const SIDE_FILL = '#c0b7ac'
const EDGE = '#a89d90'
const ROOF_EDGE = '#c2410c'

function project(x: number, y: number, z: number): [number, number] {
  return [(x - z) * ISO_COS, (x + z) * ISO_SIN - y]
}

function points(corners: [number, number][]): string {
  return corners.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(' ')
}

type BoxFaces = {
  key: string
  top: string
  front: string
  side: string
  corners: [number, number][]
}

function boxFaces(module: PreviewModule): BoxFaces {
  const [x0, z0] = module.origin
  const x1 = x0 + module.size[0]
  const z1 = z0 + module.size[1]
  const h = BOX_HEIGHT
  const top: [number, number][] = [
    project(x0, h, z0),
    project(x1, h, z0),
    project(x1, h, z1),
    project(x0, h, z1),
  ]
  const front: [number, number][] = [
    project(x0, h, z1),
    project(x1, h, z1),
    project(x1, 0, z1),
    project(x0, 0, z1),
  ]
  const side: [number, number][] = [
    project(x1, h, z0),
    project(x1, h, z1),
    project(x1, 0, z1),
    project(x1, 0, z0),
  ]
  return {
    key: `${x0}:${z0}:${x1}:${z1}`,
    top: points(top),
    front: points(front),
    side: points(side),
    corners: [...top, ...front, ...side],
  }
}

/**
 * Isometric preview of a module composition. Renders nothing for an empty
 * array. The camera looks from the +X/+Z quadrant, so boxes are drawn
 * back-to-front by plan depth (x + z) — painter's algorithm, no z-buffer.
 */
export function ModelPreview({
  modules,
  className,
}: {
  modules: PreviewModule[]
  className?: string
}) {
  if (modules.length === 0) return null
  const sorted = [...modules].sort(
    (a, b) => a.origin[0] + a.origin[1] - (b.origin[0] + b.origin[1]),
  )
  const boxes = sorted.map(boxFaces)
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const box of boxes) {
    for (const [x, y] of box.corners) {
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
    }
  }
  const viewBox = [
    (minX - PADDING).toFixed(3),
    (minY - PADDING).toFixed(3),
    (maxX - minX + PADDING * 2).toFixed(3),
    (maxY - minY + PADDING * 2).toFixed(3),
  ].join(' ')
  return (
    <svg
      aria-hidden
      className={className}
      preserveAspectRatio="xMidYMid meet"
      viewBox={viewBox}
      xmlns="http://www.w3.org/2000/svg"
    >
      {boxes.map((box) => (
        <g key={box.key} strokeLinejoin="round">
          <polygon fill={FRONT_FILL} points={box.front} stroke={EDGE} strokeWidth={0.04} />
          <polygon fill={SIDE_FILL} points={box.side} stroke={EDGE} strokeWidth={0.04} />
          <polygon fill={TOP_FILL} points={box.top} stroke={ROOF_EDGE} strokeWidth={0.16} />
        </g>
      ))}
    </svg>
  )
}
