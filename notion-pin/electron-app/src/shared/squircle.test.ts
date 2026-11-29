import { describe, expect, it } from 'vitest'
import {
  PATH_CLOSE,
  PATH_CUBIC,
  PATH_LINE,
  PATH_MOVE,
  WINDOW_CORNER,
  squircleCorner,
  squircleMask,
  squircleMorphFrames,
  collapsedFace,
  FACE_PADDING,
  WINDOW_MORPH
} from './squircle'
import { COLLAPSED_HEIGHT, COLLAPSED_SIZE } from '../main/windowState'

const close = (a: number, b: number, tolerance = 1e-6): void =>
  expect(Math.abs(a - b)).toBeLessThan(tolerance)

describe('squircle window corners', () => {
  it('matches Figma corner smoothing: the curve spans (1 + smoothing) × radius', () => {
    const corner = squircleCorner(16, 0.6)
    close(corner.extent, 25.6)
    const end = corner.segments.at(-1)!.end
    close(end[0], 0)
    close(end[1], 25.6)
  })

  it('keeps the middle section on the corner circle', () => {
    const r = 16
    const [, arc] = squircleCorner(r, 0.6).segments
    // Midpoint of the cubic must sit on the circle centred at (-r, r).
    const start = squircleCorner(r, 0.6).segments[0].end
    const point = [0, 1].map(
      (axis) =>
        0.125 * start[axis] + 0.375 * arc.c1[axis] + 0.375 * arc.c2[axis] + 0.125 * arc.end[axis]
    )
    close(Math.hypot(point[0] + r, point[1] - r), r, 0.01)
  })

  it('builds one closed outline that fits the collapsed window', () => {
    const mask = squircleMask(WINDOW_CORNER.radius, WINDOW_CORNER.smoothing)
    expect(mask.width).toBeCloseTo(mask.insets.left + mask.insets.right + 1)
    expect(mask.width).toBeLessThanOrEqual(COLLAPSED_HEIGHT + 1)
    expect(mask.ops[0]).toBe(PATH_MOVE)
    expect(mask.ops.at(-1)).toBe(PATH_CLOSE)
    expect(mask.ops.filter((op) => op === PATH_CUBIC)).toHaveLength(12)
    expect(mask.ops.filter((op) => op === PATH_LINE)).toHaveLength(3)
  })

  it('keeps margins outside the outline and inside the stretch-free caps', () => {
    const margin = { top: 6, right: 1, bottom: 1, left: 6 }
    const mask = squircleMask(20, 0, margin)
    expect(mask.insets).toEqual({ top: 26, right: 21, bottom: 21, left: 26 })
    expect(mask.width).toBe(48)
    // The first point sits on the top edge, inset by the top margin.
    expect(mask.ops.slice(1, 3)).toEqual([mask.width - 1 - 20, 6])
  })

  it('places the glass circle exactly under the face artwork head', () => {
    const face = collapsedFace(COLLAPSED_SIZE)
    // The artwork sits at the top-right, leaving room below and right for its shadow.
    expect(face.artwork.height).toBeCloseTo(COLLAPSED_SIZE - FACE_PADDING.bottom)
    expect(face.artwork.left + face.artwork.width).toBeCloseTo(COLLAPSED_SIZE - FACE_PADDING.right)
    expect(face.glass.cx).toBeCloseTo(face.artwork.left + 88.737 * face.scale)
    expect(face.glass.cy).toBeCloseTo(91.808 * face.scale)
    // The apple needs room above and to the left; the circle nearly touches the other edges.
    expect(face.glass.margin.left).toBeGreaterThan(5)
    expect(face.glass.margin.top).toBeGreaterThan(5)
    expect(face.glass.margin.right).toBeLessThan(FACE_PADDING.right + 2)
    expect(face.glass.margin.bottom).toBeLessThan(FACE_PADDING.bottom + 2)
  })

  it('morphs from the face circle to the window squircle in even steps', () => {
    expect(WINDOW_MORPH.diameter).toBe(COLLAPSED_SIZE)
    const frames = squircleMorphFrames(WINDOW_MORPH.diameter, WINDOW_CORNER, WINDOW_MORPH.frames)
    const { glass } = collapsedFace(COLLAPSED_SIZE)
    expect(frames).toHaveLength(WINDOW_MORPH.frames)
    expect(frames[0]).toEqual(squircleMask(glass.r, 0, glass.margin))
    expect(frames.at(-1)).toEqual(squircleMask(WINDOW_CORNER.radius, WINDOW_CORNER.smoothing))
    // The collapsed end is the window's own size, so the circle is never squeezed.
    expect(frames[0].width).toBeCloseTo(COLLAPSED_SIZE + 1, 0)
    expect(frames[0].height).toBeCloseTo(COLLAPSED_SIZE + 1, 0)
  })
})
