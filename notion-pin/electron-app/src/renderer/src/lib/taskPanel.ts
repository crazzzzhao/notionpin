import type { TaskPanelRequest } from '../../../shared/taskPanel'
import type { WindowBounds } from '../../../shared/windowState'

// Unlike window chrome, anchors move inside a scroller. Measure in viewport
// coordinates immediately before opening, without rounding fractional zoom.
export function panelAnchor(button: HTMLElement): WindowBounds {
  const { x, y, width, height } = button.getBoundingClientRect()
  return { x, y, width, height }
}

// null requests the web fallback. Cancellation is always a distinct result.
export async function presentPanel(
  button: HTMLElement,
  request: TaskPanelRequest
): Promise<string | null> {
  if (!window.windowAPI?.taskPanel) return null
  try {
    const result = await window.windowAPI.taskPanel(request)
    return button.isConnected ? result : 'cancel'
  } catch {
    return button.isConnected ? null : 'cancel'
  }
}
