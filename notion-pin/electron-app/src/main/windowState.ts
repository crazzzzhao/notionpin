import type { BrowserWindow } from 'electron'
import type { WindowBounds } from '../shared/windowState'

/** Collapsed windows become a circle of this diameter, pinned to the top-right corner. */
export const COLLAPSED_SIZE = 60
/** Kept for callers that only care about the collapsed height. */
export const COLLAPSED_HEIGHT = COLLAPSED_SIZE
export const DEFAULT_EXPANDED_HEIGHT = 420
export const DEFAULT_EXPANDED_WIDTH = 400
export const WINDOW_SAVE_DELAY_MS = 200
const RESIZE_SETTLE_DELAY_MS = 100
const RESIZE_TIMEOUT_MS = 1000

export interface SavedWindowState {
  isCollapsed: boolean
  windowBounds: WindowBounds
  expandedHeight: number
  expandedWidth: number
}

type NativeWindow = Pick<
  BrowserWindow,
  'getBounds' | 'setBounds' | 'isDestroyed' | 'on' | 'removeListener'
>

export interface WindowStateHooks {
  /** Runs before the native frame changes (e.g. relax the minimum size, start the morph). */
  onTransitionStart?: (collapsed: boolean, from: WindowBounds, to: WindowBounds) => void
  /** Runs once the native frame has settled in its new state. */
  onTransitionEnd?: (collapsed: boolean) => void
  /** Keeps a restored expanded window on screen. */
  fitToScreen?: (bounds: WindowBounds) => WindowBounds
  /** Animates the frame itself; returns false to fall back to Electron's animated setBounds. */
  animateTo?: (bounds: WindowBounds) => boolean
}

export function normalizeExpandedHeight(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= COLLAPSED_HEIGHT
    ? Math.round(value)
    : DEFAULT_EXPANDED_HEIGHT
}

export function normalizeExpandedWidth(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= DEFAULT_EXPANDED_WIDTH
    ? Math.round(value)
    : DEFAULT_EXPANDED_WIDTH
}

/** The circle shares the expanded window's top-right corner. */
export function collapsedBounds(bounds: WindowBounds): WindowBounds {
  return {
    x: bounds.x + bounds.width - COLLAPSED_SIZE,
    y: bounds.y,
    width: COLLAPSED_SIZE,
    height: COLLAPSED_SIZE
  }
}

/** Grows back from the circle's top-right corner. */
export function expandedBounds(circle: WindowBounds, width: number, height: number): WindowBounds {
  return { x: circle.x + circle.width - width, y: circle.y, width, height }
}

const sameSize = (a: WindowBounds, b: WindowBounds): boolean =>
  a.width === b.width && a.height === b.height

/** Owns native geometry; synchronous storage stays out of animation frames. */
export class WindowStateController {
  private collapsed: boolean
  private expandedHeight: number
  private expandedWidth: number
  private saveTimer: ReturnType<typeof setTimeout> | undefined
  private resizeTimer: ReturnType<typeof setTimeout> | undefined
  private resizeSettleTimer: ReturnType<typeof setTimeout> | undefined
  private target: WindowBounds | undefined
  private pending: Promise<boolean> | undefined
  private finishResize: (() => void) | undefined
  private lastSaved = ''

  constructor(
    private readonly window: NativeWindow,
    initial: { isCollapsed: boolean; expandedHeight: number; expandedWidth?: number },
    private readonly persist: (state: SavedWindowState) => void,
    private readonly hooks: WindowStateHooks = {}
  ) {
    this.collapsed = initial.isCollapsed
    this.expandedHeight = normalizeExpandedHeight(initial.expandedHeight)
    this.expandedWidth = normalizeExpandedWidth(initial.expandedWidth)
    window.on('move', this.scheduleSave)
    window.on('resize', this.onResize)
    window.on('resized', this.onResized)
    window.on('close', this.flush)
    window.on('closed', this.dispose)
  }

  getState = (): {
    isCollapsed: boolean
    bounds: WindowBounds
    expandedSize: { width: number; height: number }
  } => ({
    isCollapsed: this.collapsed,
    bounds: this.window.getBounds(),
    expandedSize: { width: this.expandedWidth, height: this.expandedHeight }
  })

  setCollapsed = async (collapsed: boolean, animate: boolean): Promise<boolean> => {
    while (this.pending) await this.pending
    if (this.window.isDestroyed()) throw new Error('Window is closed')
    if (collapsed === this.collapsed) return this.collapsed

    clearTimeout(this.saveTimer)
    const bounds = this.window.getBounds()
    if (!this.collapsed) {
      this.expandedHeight = normalizeExpandedHeight(bounds.height)
      this.expandedWidth = normalizeExpandedWidth(bounds.width)
    }
    const previousCollapsed = this.collapsed
    this.collapsed = collapsed
    const fit = this.hooks.fitToScreen ?? ((next: WindowBounds) => next)
    const target = collapsed
      ? collapsedBounds(bounds)
      : fit(expandedBounds(bounds, this.expandedWidth, this.expandedHeight))

    let resolveResize!: (value: boolean) => void
    const completion = new Promise<boolean>((resolve) => {
      resolveResize = resolve
    })
    this.pending = completion
    this.target = target
    this.finishResize = () => {
      clearTimeout(this.resizeTimer)
      clearTimeout(this.resizeSettleTimer)
      this.target = undefined
      this.finishResize = undefined
      this.pending = undefined
      try {
        this.hooks.onTransitionEnd?.(this.collapsed)
      } catch {
        console.warn('Window transition cleanup failed')
      }
      // Let the last native frame and the IPC reply finish before synchronous I/O.
      // A new toggle cancels this trailing save; close still flushes immediately.
      this.scheduleSave()
      resolveResize(this.collapsed)
    }
    // 'resized' normally completes the request. A missing event must not lock IPC.
    this.resizeTimer = setTimeout(() => this.finishResize?.(), RESIZE_TIMEOUT_MS)
    try {
      this.hooks.onTransitionStart?.(collapsed, bounds, target)
      if (!(animate && this.hooks.animateTo?.(target))) this.window.setBounds(target, animate)
      if (!animate || sameSize(bounds, target)) this.finishResize?.()
    } catch (error) {
      this.collapsed = previousCollapsed
      this.finishResize?.()
      throw error
    }
    return completion
  }

  private scheduleSave = (): void => {
    if (this.pending) return
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(this.flush, WINDOW_SAVE_DELAY_MS)
  }

  private hasReachedTarget = (): boolean =>
    this.target !== undefined &&
    !this.window.isDestroyed() &&
    sameSize(this.window.getBounds(), this.target)

  private onResize = (): void => {
    clearTimeout(this.resizeSettleTimer)
    if (!this.pending) {
      this.scheduleSave()
      return
    }
    if (!this.hasReachedTarget()) return
    // Some native resizes reach the target without a 'resized' acknowledgement.
    // Observe a quiet final frame so later clicks do not queue behind the timeout.
    this.resizeSettleTimer = setTimeout(() => {
      if (this.hasReachedTarget()) this.finishResize?.()
    }, RESIZE_SETTLE_DELAY_MS)
  }

  private onResized = (): void => {
    if (this.finishResize) {
      if (this.hasReachedTarget()) this.finishResize()
    } else this.scheduleSave()
  }

  flush = (): void => {
    clearTimeout(this.saveTimer)
    if (this.window.isDestroyed()) return
    const bounds = this.window.getBounds()
    if (!this.collapsed && !this.pending) {
      this.expandedHeight = normalizeExpandedHeight(bounds.height)
      this.expandedWidth = normalizeExpandedWidth(bounds.width)
    }
    const snapshot: SavedWindowState = {
      isCollapsed: this.collapsed,
      // Closing mid-animation should restore its intended geometry, not a partial frame.
      windowBounds: this.pending && this.target ? { ...this.target } : bounds,
      expandedHeight: this.expandedHeight,
      expandedWidth: this.expandedWidth
    }
    const serialized = JSON.stringify(snapshot)
    if (serialized === this.lastSaved) return
    try {
      this.persist(snapshot)
      this.lastSaved = serialized
    } catch {
      // A disk error must not leave the window transition or its button stuck.
      console.warn('Could not save window geometry')
    }
  }

  private dispose = (): void => {
    this.finishResize?.()
    clearTimeout(this.saveTimer)
    clearTimeout(this.resizeTimer)
    clearTimeout(this.resizeSettleTimer)
    this.window.removeListener('move', this.scheduleSave)
    this.window.removeListener('resize', this.onResize)
    this.window.removeListener('resized', this.onResized)
    this.window.removeListener('close', this.flush)
    this.window.removeListener('closed', this.dispose)
  }
}
