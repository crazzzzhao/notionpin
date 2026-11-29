import { app, type BrowserWindow } from 'electron'
import { join } from 'path'
import {
  WINDOW_CORNER,
  WINDOW_MORPH,
  squircleMask,
  squircleMorphFrames,
  collapsedFace,
  type SquircleMask
} from '../shared/squircle'

// NSGlassEffectView.Style: 0 regular, 1 clear. Regular keeps the face readable over dark
// desktops; clear lets dark backgrounds swallow the black linework.
const FACE_GLASS_STYLE = 0

type MaskFrame = Pick<SquircleMask, 'ops' | 'width' | 'height' | 'insets'>

interface WindowShapeAddon {
  applyMask(handle: Buffer, mask: MaskFrame, clipContent: boolean): boolean
  morphMask(handle: Buffer, frames: MaskFrame[], smallSide: number, largeSide: number): boolean
  setMaterial(handle: Buffer, material: string): boolean
  setLiquidGlass?(
    handle: Buffer,
    visible: boolean,
    x: number,
    y: number,
    size: number,
    style: number
  ): boolean
  liquidGlassAvailable?(): boolean
  animateFrame(
    handle: Buffer,
    x: number,
    y: number,
    width: number,
    height: number,
    durationMs: number
  ): boolean
}

/** 'squircle' is the expanded window; 'circle' is the collapsed face's glass circle. */
export type WindowShapeKind = 'squircle' | 'circle'

export interface WindowShape {
  /** Sets one fixed outline. */
  set(kind: WindowShapeKind): boolean
  /**
   * Morphs the glass outline between the collapsed circle and the squircle as the window's
   * shorter side moves between the collapsed size and `largeSide`, on every native resize
   * step.
   */
  morph(largeSide: number): boolean
  /**
   * Animates the window to `bounds` (top-right corner fixed) with display-synchronised
   * frame steps; AppKit's animated setFrame lets the surface drift from the frame.
   */
  animate(bounds: { x: number; y: number; width: number; height: number }, ms: number): boolean
  /** Switches the vibrancy material in place (the mask stays). */
  setMaterial(material: string): boolean
  /** The system Liquid Glass (macOS 26+) is available for the collapsed face. */
  readonly liquidGlass: boolean
  /** Shows or hides the system Liquid Glass behind the collapsed face. */
  setFaceGlass(visible: boolean): boolean
}

/**
 * Loads the macOS window-shape addon. When it is missing or fails to load, the window keeps
 * Electron's native rounded corners.
 */
export function loadWindowShape(): WindowShapeAddon | null {
  if (process.platform !== 'darwin') return null
  try {
    const module = { exports: {} as Partial<WindowShapeAddon> }
    // Packaged builds unpack this file next to app.asar; Electron resolves the path.
    process.dlopen(module, join(app.getAppPath(), 'resources/native/window_shape.node'))
    const { applyMask, morphMask, animateFrame } = module.exports
    return typeof applyMask === 'function' &&
      typeof morphMask === 'function' &&
      typeof animateFrame === 'function' &&
      typeof module.exports.setMaterial === 'function'
      ? (module.exports as WindowShapeAddon)
      : null
  } catch (error) {
    console.warn('Squircle window corners unavailable:', error)
    return null
  }
}

const frame = ({ ops, width, height, insets }: SquircleMask): MaskFrame => ({
  ops,
  width,
  height,
  insets
})

/**
 * The expanded window clips the glass and the web contents with one native mask, so no CSS
 * outline can drift from it. The collapsed window clips only the glass to the face's circle,
 * leaving the web artwork (the apple) free to break out of it.
 */
export function createWindowShape(
  window: BrowserWindow,
  addon: WindowShapeAddon,
  initial: WindowShapeKind
): WindowShape | null {
  const morphFrames = squircleMorphFrames(
    WINDOW_MORPH.diameter,
    WINDOW_CORNER,
    WINDOW_MORPH.frames
  ).map(frame)
  const masks: Record<WindowShapeKind, { mask: MaskFrame; clipContent: boolean }> = {
    squircle: {
      mask: frame(squircleMask(WINDOW_CORNER.radius, WINDOW_CORNER.smoothing)),
      clipContent: true
    },
    circle: { mask: morphFrames[0], clipContent: false }
  }

  const call = (label: string, apply: (handle: Buffer) => boolean): boolean => {
    if (window.isDestroyed()) return false
    try {
      return apply(window.getNativeWindowHandle())
    } catch (error) {
      console.warn(`Failed to ${label}:`, error)
      return false
    }
  }

  const set = (kind: WindowShapeKind): boolean =>
    call('apply window shape', (handle) =>
      addon.applyMask(handle, masks[kind].mask, masks[kind].clipContent)
    )

  const morph = (largeSide: number): boolean =>
    call('morph window shape', (handle) =>
      addon.morphMask(
        handle,
        morphFrames,
        WINDOW_MORPH.diameter,
        Math.max(largeSide, WINDOW_MORPH.diameter)
      )
    )

  const animate: WindowShape['animate'] = ({ x, y, width, height }, ms) =>
    call('animate window frame', (handle) => addon.animateFrame(handle, x, y, width, height, ms))

  const setMaterial: WindowShape['setMaterial'] = (material) =>
    call('set window material', (handle) => addon.setMaterial(handle, material))

  const face = collapsedFace(WINDOW_MORPH.diameter).glass
  const liquidGlass = addon.liquidGlassAvailable?.() === true
  const setFaceGlass: WindowShape['setFaceGlass'] = (visible) =>
    liquidGlass &&
    call('set liquid glass', (handle) =>
      addon.setLiquidGlass!(
        handle,
        visible,
        face.cx - face.r,
        face.cy - face.r,
        face.r * 2,
        FACE_GLASS_STYLE
      )
    )

  return set(initial) ? { set, morph, animate, setMaterial, liquidGlass, setFaceGlass } : null
}
