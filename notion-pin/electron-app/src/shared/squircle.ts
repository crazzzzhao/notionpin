// Apple-style continuous ("squircle") corners, using Figma's corner-smoothing geometry.
// The native module clips the vibrancy glass (and, when expanded, the web contents) with
// these outlines.

export const WINDOW_CORNER = { radius: 16, smoothing: 0.6 } as const
/** The collapsed window's size and how many outlines the corner morph steps through. */
export const WINDOW_MORPH = { diameter: 60, frames: 16 } as const

// Path operations understood by the native module: op code followed by its points.
export const PATH_MOVE = 0
export const PATH_LINE = 1
export const PATH_CUBIC = 2
export const PATH_CLOSE = 3

type Point = readonly [number, number]
type CornerSegment = { c1: Point; c2: Point; end: Point }

export interface SquircleCorner {
  /** Distance from the corner along each edge where the curve starts. */
  extent: number
  /** Top-right corner, relative to the corner point, starting on the top edge. */
  segments: CornerSegment[]
}

export function squircleCorner(radius: number, smoothing: number): SquircleCorner {
  const r = radius
  const s = Math.min(Math.max(smoothing, 0), 1)
  const p = (1 + s) * r
  const arcMeasure = 90 * (1 - s)
  const toRad = Math.PI / 180
  const arcSectionLength = Math.sin((arcMeasure / 2) * toRad) * r * Math.SQRT2
  const angleAlpha = (90 - arcMeasure) / 2
  const p3ToP4Distance = r * Math.tan((angleAlpha / 2) * toRad)
  const angleBeta = 45 * s
  const c = p3ToP4Distance * Math.cos(angleBeta * toRad)
  const d = c * Math.tan(angleBeta * toRad)
  const b = (p - arcSectionLength - c - d) / 3
  const a = 2 * b

  // Offsets from the top-right corner point (y grows downward).
  const start: Point = [-p, 0]
  const p1: Point = [-p + a + b + c, d]
  const p2: Point = [p1[0] + arcSectionLength, p1[1] + arcSectionLength]
  const center: Point = [-r, r]

  // The circular middle section, as one cubic (it spans less than 90 degrees).
  const t1 = Math.atan2(p1[1] - center[1], p1[0] - center[0])
  const t2 = Math.atan2(p2[1] - center[1], p2[0] - center[0])
  const k = (4 / 3) * Math.tan((t2 - t1) / 4)

  return {
    extent: p,
    segments: [
      { c1: [start[0] + a, 0], c2: [start[0] + a + b, 0], end: p1 },
      {
        c1: [p1[0] - k * r * Math.sin(t1), p1[1] + k * r * Math.cos(t1)],
        c2: [p2[0] + k * r * Math.sin(t2), p2[1] - k * r * Math.cos(t2)],
        end: p2
      },
      { c1: [p2[0] + d, p2[1] + c], c2: [p2[0] + d, p2[1] + b + c], end: [0, p] }
    ]
  }
}

// Rotate a top-right offset clockwise by quarter turns to serve the other corners.
const rotations: ((point: Point) => Point)[] = [
  ([x, y]) => [x, y],
  ([x, y]) => [-y, x],
  ([x, y]) => [-x, -y],
  ([x, y]) => [y, -x]
]

export interface Edges {
  top: number
  right: number
  bottom: number
  left: number
}

const NO_MARGIN: Edges = { top: 0, right: 0, bottom: 0, left: 0 }

export interface SquircleMask {
  /** Mask size in points: two corners (plus margins) and a one-point stretchable centre. */
  width: number
  height: number
  /** Cap insets; only the centre row/column stretches, so corners and margins keep size. */
  insets: Edges
  /** Flattened path operations for the native module. */
  ops: number[]
  /** The same outline as an SVG path. */
  svgPath: string
}

/**
 * A continuous-corner outline as a nine-slice mask. `margin` leaves transparent space
 * outside the outline on each side (it stays fixed when the mask stretches).
 */
export function squircleMask(
  radius: number,
  smoothing: number,
  margin: Edges = NO_MARGIN
): SquircleMask {
  const corner = squircleCorner(radius, smoothing)
  // Exact (not rounded) so the collapsed outline is the window's size, not squeezed into it.
  const extent = corner.extent
  const insets: Edges = {
    top: margin.top + extent,
    right: margin.right + extent,
    bottom: margin.bottom + extent,
    left: margin.left + extent
  }
  const width = insets.left + insets.right + 1
  const height = insets.top + insets.bottom + 1
  const origins: Point[] = [
    [width - margin.right, margin.top],
    [width - margin.right, height - margin.bottom],
    [margin.left, height - margin.bottom],
    [margin.left, margin.top]
  ]
  const ops: number[] = []
  const svg: string[] = []
  const fmt = (n: number): string => String(Math.round(n * 1000) / 1000)
  const at = (corner: number, offset: Point): Point => {
    const [x, y] = rotations[corner](offset)
    return [origins[corner][0] + x, origins[corner][1] + y]
  }

  for (let index = 0; index < 4; index++) {
    const begin = at(index, [-corner.extent, 0])
    if (index === 0) {
      ops.push(PATH_MOVE, ...begin)
      svg.push(`M${fmt(begin[0])} ${fmt(begin[1])}`)
    } else {
      ops.push(PATH_LINE, ...begin)
      svg.push(`L${fmt(begin[0])} ${fmt(begin[1])}`)
    }
    for (const segment of corner.segments) {
      const points = [segment.c1, segment.c2, segment.end].map((point) => at(index, point))
      ops.push(PATH_CUBIC, ...points.flat())
      svg.push(`C${points.map(([x, y]) => `${fmt(x)} ${fmt(y)}`).join(' ')}`)
    }
  }
  // Closing returns along the top edge to the first corner's start.
  ops.push(PATH_CLOSE)
  svg.push('Z')
  return { width, height, insets, ops, svgPath: svg.join(' ') }
}

/**
 * The collapsed window shows the shared face artwork (nopin-ink, nopin-nose and nopin-apple,
 * 162×165) scaled to the window's height and pinned to its top-right
 * corner. The glass is the face's circle; the apple above it sits on transparent window,
 * breaking the outline. Numbers come from the artwork: head circle centre (88.737, 91.808), radius
 * 68.455 with an 8-unit stroke.
 */
/** Room around the face inside the collapsed window for its drop shadow. */
export const FACE_PADDING = { right: 3, bottom: 8 } as const

export function collapsedFace(windowSize: number): {
  scale: number
  artwork: { left: number; width: number; height: number }
  glass: { cx: number; cy: number; r: number; margin: Edges }
} {
  const canvas = { width: 162, height: 165 }
  const scale = (windowSize - FACE_PADDING.bottom) / canvas.height
  const left = windowSize - FACE_PADDING.right - canvas.width * scale
  // The glass reaches the outer edge of the head ring (now a glass-material line), minus a
  // hair so its light outer rim stays inside the window.
  const r = (68.455 + 4) * scale - 0.3
  const cx = left + 88.737 * scale
  const cy = 91.808 * scale
  return {
    scale,
    artwork: { left, width: canvas.width * scale, height: canvas.height * scale },
    glass: {
      cx,
      cy,
      r,
      margin: {
        top: cy - r,
        right: windowSize - (cx + r),
        bottom: windowSize - (cy + r),
        left: cx - r
      }
    }
  }
}

/**
 * Outlines from the collapsed face circle (t = 0) to the window's squircle (t = 1).
 * Radius, smoothing and the margins around the circle are interpolated together, so every
 * frame is a valid continuous-corner outline and the clipping changes gradually.
 */
export function squircleMorphFrames(
  windowSize: number,
  corner: { radius: number; smoothing: number },
  count: number
): SquircleMask[] {
  const { glass } = collapsedFace(windowSize)
  const frames: SquircleMask[] = []
  for (let index = 0; index < count; index++) {
    const t = count === 1 ? 1 : index / (count - 1)
    const lerp = (from: number, to: number): number => from + (to - from) * t
    frames.push(
      squircleMask(lerp(glass.r, corner.radius), lerp(0, corner.smoothing), {
        top: lerp(glass.margin.top, 0),
        right: lerp(glass.margin.right, 0),
        bottom: lerp(glass.margin.bottom, 0),
        left: lerp(glass.margin.left, 0)
      })
    )
  }
  return frames
}
