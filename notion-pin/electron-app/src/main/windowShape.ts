import type { TaskPanelRequest } from '../shared/taskPanel'
import type { Toast } from '../shared/toast'
import { app, type BrowserWindow } from 'electron'
import { join } from 'path'
import type { WindowBounds } from '../shared/windowState'
import {
  WINDOW_CORNER,
  WINDOW_MORPH,
  squircleMask,
  squircleMorphFrames,
  collapsedFace,
  type SquircleMask
} from '../shared/squircle'

import ink from '../renderer/src/assets/nopin-ink.svg?raw'
import nose from '../renderer/src/assets/nopin-nose.svg?raw'
import apple from '../renderer/src/assets/nopin-apple.svg?raw'

// Only bundled artwork crosses this bridge. No renderer-supplied paths or SVG.
const orb = JSON.stringify({ ...collapsedFace(WINDOW_MORPH.diameter), ink, nose, apple })

type MaskFrame = Pick<SquircleMask, 'ops' | 'width' | 'height' | 'insets'>

interface WindowShapeAddon {
  applyMask(handle: Buffer, mask: MaskFrame, clipContent: boolean): boolean
  morphMask(handle: Buffer, frames: MaskFrame[], smallSide: number, largeSide: number): boolean
  setMaterial(handle: Buffer, material: string): boolean
  setOrb?(handle: Buffer, artwork?: string): boolean
  orbFeedback?(handle: Buffer, state: number): boolean
  taskPanel?(handle: Buffer, json?: string, callback?: (value: string | null) => void): boolean
  setControlGlass?(handle: Buffer, bounds: WindowBounds[]): boolean
  setToast?(handle: Buffer, json?: string): boolean
  setTabGlass?(handle: Buffer, bounds: WindowBounds | null, animate: boolean): boolean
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
  /** True only while the native artwork and material are both installed. */
  readonly nativeOrb: boolean
  orbFeedback(state: number): boolean
  setFaceGlass(visible: boolean): boolean
  openSettings(initial: object, onEvent: (raw: string | null) => void): boolean
  updateSettings(data: object): boolean
  showPanel(request: TaskPanelRequest): Promise<string | null>
  dismissPanel(): void
  setToast(toast: Toast | null, zoom?: number): boolean
  setControlGlass(bounds: WindowBounds[]): boolean
  setTabGlass(bounds: WindowBounds | null, animate?: boolean): boolean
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
 * leaving room for the apple above the glass.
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

  const liquidGlass = addon.liquidGlassAvailable?.() === true
  let nativeOrb = false
  const setFaceGlass: WindowShape['setFaceGlass'] = (visible) => {
    const installed = call('update collapsed face', (handle) =>
      visible ? !!addon.setOrb?.(handle, orb) : !!addon.setOrb?.(handle)
    )
    nativeOrb = visible && installed
    return installed
  }
  const orbFeedback: WindowShape['orbFeedback'] = (state) =>
    nativeOrb && call('animate collapsed face', (handle) => !!addon.orbFeedback?.(handle, state))

  const openSettings: WindowShape['openSettings'] = (initial, onEvent) =>
    call(
      'open settings',
      (handle) =>
        addon.taskPanel?.(handle, JSON.stringify({ kind: 'settings', ...initial }), onEvent) ??
        false
    )
  const updateSettings: WindowShape['updateSettings'] = (data) =>
    call('update settings', (handle) => addon.taskPanel?.(handle, JSON.stringify(data)) ?? false)

  const showPanel: WindowShape['showPanel'] = (request) =>
    new Promise((resolve) => {
      const started = call(
        'present task panel',
        (handle) => addon.taskPanel?.(handle, JSON.stringify(request), resolve) ?? false
      )
      if (!started) resolve(null)
    })

  const dismissPanel = (): void => {
    call('dismiss task panel', (handle) => addon.taskPanel?.(handle) ?? false)
  }

  const setToast: WindowShape['setToast'] = (toast, zoom = 1) =>
    call('update toast', (handle) =>
      toast
        ? !!addon.setToast?.(
            handle,
            JSON.stringify({ message: toast.message, type: toast.type, zoom })
          )
        : !!addon.setToast?.(handle)
    )

  const setControlGlass: WindowShape['setControlGlass'] = (bounds) =>
    liquidGlass &&
    call('position control glass', (handle) => addon.setControlGlass?.(handle, bounds) ?? false)

  const setTabGlass: WindowShape['setTabGlass'] = (bounds, animate = false) =>
    call('position tab glass', (handle) => addon.setTabGlass?.(handle, bounds, animate) ?? false)

  return set(initial)
    ? {
        set,
        morph,
        animate,
        setMaterial,
        liquidGlass,
        get nativeOrb() {
          return nativeOrb
        },
        orbFeedback,
        setFaceGlass,
        setTabGlass,
        setToast,
        setControlGlass,
        openSettings,
        updateSettings,
        showPanel,
        dismissPanel
      }
    : null
}
