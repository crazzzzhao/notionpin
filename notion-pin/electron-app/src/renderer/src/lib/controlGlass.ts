import { useLayoutEffect } from 'react'
import type { WindowBounds } from '../../../shared/windowState'

// Offset geometry ignores Motion's temporary transforms. Send only the settled
// destination to AppKit, even when a longer label moves the other columns.
export function destination(button: HTMLElement): WindowBounds {
  let x = 0
  let y = 0
  for (let el: HTMLElement | null = button; el; el = el.offsetParent as HTMLElement | null) {
    x += el.offsetLeft
    y += el.offsetTop
  }
  return { x, y, width: button.offsetWidth, height: button.offsetHeight }
}

// Button clicks and keyboard focus remain in Chromium. Only fixed controls
// get AppKit views, keeping the number of surfaces independent of task count.
export function useControlGlass(expanded: boolean, configured: boolean): void {
  useLayoutEffect(() => {
    const setGlass = window.windowAPI?.setControlGlass
    if (!expanded || !setGlass) return
    const controls = Array.from(document.querySelectorAll<HTMLElement>('[data-window-action]'))
    let version = 0
    let previous = ''
    const sync = (): void => {
      const rects = controls.map(destination)
      const key = JSON.stringify([window.devicePixelRatio, rects])
      if (previous === key) return
      previous = key
      const request = ++version
      void setGlass(rects)
        .catch(() => false)
        .then((visible) => {
          if (request === version)
            document.documentElement.toggleAttribute('data-native-actions', visible)
        })
    }
    sync()
    const resize = new ResizeObserver(sync)
    controls.forEach((control) => resize.observe(control))
    const footer = document.querySelector('footer')
    if (footer) resize.observe(footer)
    window.addEventListener('resize', sync)
    return () => {
      version++
      resize.disconnect()
      window.removeEventListener('resize', sync)
      document.documentElement.removeAttribute('data-native-actions')
      void setGlass([]).catch(() => {})
    }
  }, [expanded, configured])
}
