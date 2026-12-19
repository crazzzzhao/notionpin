import { useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { WindowBounds } from '../../../../shared/windowState'
import { destination } from '@/lib/controlGlass'

// Only the selected capsule can start a scrub. Capture on the rail so releasing
// a drag never also clicks the original button. Leave ordinary clicks alone.
function bindScrub(
  rail: HTMLElement,
  button: HTMLElement,
  move: (rect: WindowBounds, animate: boolean) => void
): () => void {
  const events = new AbortController()
  const options = { signal: events.signal }
  let drag: { id: number; start: number; rect: WindowBounds; active: boolean } | null = null
  button.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || !event.isPrimary || !rail.dataset.nativeLens) return
      button.setPointerCapture(event.pointerId)
      drag = { id: event.pointerId, start: event.clientX, rect: destination(button), active: false }
    },
    options
  )
  rail.addEventListener(
    'pointermove',
    (event) => {
      if (!drag || drag.id !== event.pointerId) return
      const dx = event.clientX - drag.start
      if (!drag.active) {
        if (Math.abs(dx) < 4) return
        rail.setPointerCapture(drag.id)
        drag.active = true
      }
      const bounds = rail.getBoundingClientRect()
      const x = Math.max(bounds.left, Math.min(bounds.right - drag.rect.width, drag.rect.x + dx))
      move({ ...drag.rect, x }, false)
    },
    options
  )
  const finish = (event: PointerEvent): void => {
    if (drag?.id !== event.pointerId) return
    const { active } = drag
    drag = null
    if (!active || rail.closest('[inert]')) return
    if (event.type === 'pointerup') {
      const buttons = Array.from(rail.querySelectorAll('button'))
      const distance = (item: HTMLElement): number => {
        const rect = item.getBoundingClientRect()
        return Math.abs(event.clientX - rect.left - rect.width / 2)
      }
      const nearest = buttons.reduce((a, b) => (distance(a) < distance(b) ? a : b))
      if (nearest !== button) {
        nearest.click()
        return
      }
    }
    move(destination(button), true)
  }
  rail.addEventListener('pointerup', finish, options)
  rail.addEventListener('pointercancel', finish, options)
  rail.addEventListener(
    'lostpointercapture',
    (event) => {
      if (event.target === rail) finish(event)
    },
    options
  )
  return () => events.abort()
}

export function useTabGlass(enabled: boolean, value: string): RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null)
  const previous = useRef('')
  useLayoutEffect(() => {
    const rail = ref.current
    const setGlass = window.windowAPI?.setTabGlass
    if (!enabled || !rail || !setGlass) return
    return () => {
      previous.current = ''
      delete rail.dataset.nativeLens
      void setGlass(null, false).catch(() => {})
    }
  }, [enabled])

  useLayoutEffect(() => {
    const rail = ref.current
    const setGlass = window.windowAPI?.setTabGlass
    const panel = rail?.closest<HTMLElement>('.window-panel')
    const button = rail?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!enabled || !rail || !setGlass || !button || !panel) return
    let last = ''
    let revision = 0
    const send = (rect: WindowBounds | null, animate: boolean): void => {
      const id = ++revision
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      void setGlass(rect, animate && !reduce)
        .catch(() => false)
        .then((ok) => {
          if (revision !== id || !rect) return
          if (ok) rail.dataset.nativeLens = 'true'
          else delete rail.dataset.nativeLens
        })
    }
    const update = (): void => {
      const visible =
        panel.dataset.phase === 'expanded' && button.offsetWidth && button.offsetHeight
      const rect = visible ? destination(button) : null
      const key = JSON.stringify([rect, window.devicePixelRatio])
      if (last === key) return
      last = key
      const animate = !!previous.current && previous.current !== value
      previous.current = rect ? value : ''
      send(rect, animate)
    }
    const unbind = bindScrub(rail, button, send)
    update()
    const resize = new ResizeObserver(update)
    resize.observe(rail)
    resize.observe(button)
    const phase = new MutationObserver(update)
    phase.observe(panel, { attributes: true, attributeFilter: ['data-phase'] })
    window.addEventListener('resize', update)
    return () => {
      unbind()
      revision++
      resize.disconnect()
      phase.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [enabled, value])
  return ref
}
