import type { WindowTransitionOptions } from '../../../shared/windowState'

export type CollapsePhase = 'expanded' | 'collapsing' | 'collapsed' | 'expanding'

interface CollapseAPI {
  setCollapsed: (collapsed: boolean, options: WindowTransitionOptions) => Promise<boolean>
  getWindowState: () => Promise<{ isCollapsed: boolean }>
}

/** Latest user intent wins, without overlapping native resize requests. */
export function createWindowCollapse(
  api: CollapseAPI,
  shouldAnimate: () => boolean,
  onError: () => void,
  /**
   * Animated collapses wait this long before resizing natively, so web content has faded out
   * before the window frame moves (web content that repaints during a native resize lags it).
   */
  collapseLeadMs = 0
): {
  initialize: (collapsed: boolean) => void
  getSnapshot: () => boolean
  /** Desired state plus whether the native window has finished getting there. */
  getPhase: () => CollapsePhase
  subscribe: (listener: () => void) => () => void
  toggle: () => Promise<void>
} {
  let desired = false
  let actual = false
  let running: Promise<void> | undefined
  const listeners = new Set<() => void>()
  const notify = (): void => listeners.forEach((listener) => listener())
  const phase = (): CollapsePhase =>
    desired
      ? actual && !running
        ? 'collapsed'
        : 'collapsing'
      : !actual && !running
        ? 'expanded'
        : 'expanding'

  const reconcile = async (): Promise<void> => {
    try {
      while (desired !== actual) {
        const animate = shouldAnimate()
        if (desired && animate && collapseLeadMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, collapseLeadMs))
          // A reversal during the fade cancels the native collapse altogether.
          if (desired === actual) break
        }
        actual = await api.setCollapsed(desired, { animate })
      }
    } catch {
      try {
        actual = (await api.getWindowState()).isCollapsed
      } catch {
        // Keep the last acknowledged native state if the bridge is unavailable.
      }
      desired = actual
      notify()
      onError()
    } finally {
      running = undefined
      notify()
    }
  }

  return {
    initialize(collapsed) {
      if (running) return
      desired = actual = collapsed
      notify()
    },
    getSnapshot: () => desired,
    getPhase: phase,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    toggle() {
      desired = !desired
      notify()
      running ??= reconcile()
      return running
    }
  }
}
