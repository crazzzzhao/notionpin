import { panelAnchor, presentPanel } from '@/lib/taskPanel'
import { useCallback, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { SFSymbol } from '@/components/ui/sf-symbol'
import { getMenuPosition } from '../../../shared/menuPosition'

export type StatusOptionWithColor = { value: string; label: string; bg: string; text: string }

interface StatusMenuProps {
  id: string
  anchor: React.RefObject<HTMLButtonElement | null>
  options: StatusOptionWithColor[]
  value: string | null
  initialIndex: number
  onClose: (restoreFocus?: boolean) => void
  onChange: (value: string) => void
}

function StatusMenu({
  id,
  anchor,
  options,
  value,
  initialIndex,
  onClose,
  onChange
}: StatusMenuProps): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<ReturnType<typeof getMenuPosition> | null>(null)

  useLayoutEffect(() => {
    const menu = menuRef.current
    const trigger = anchor.current
    if (!menu || !trigger) return
    setPosition(
      getMenuPosition(
        trigger.getBoundingClientRect(),
        menu.getBoundingClientRect(),
        {
          width: window.innerWidth,
          height: window.innerHeight
        },
        getComputedStyle(trigger).direction === 'rtl' ? 'rtl' : 'ltr'
      )
    )
    const closeOutside = (event: Event): void => {
      if (!menu.contains(event.target as Node) && !trigger.contains(event.target as Node)) {
        onClose()
      }
    }
    const closeOnScroll = (event: Event): void => {
      if (!menu.contains(event.target as Node)) onClose()
    }
    const close = (): void => onClose()
    document.addEventListener('pointerdown', closeOutside, true)
    document.addEventListener('focusin', closeOutside)
    document.addEventListener('scroll', closeOnScroll, true)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true)
      document.removeEventListener('focusin', closeOutside)
      document.removeEventListener('scroll', closeOnScroll, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [anchor, initialIndex, onClose])

  useLayoutEffect(() => {
    if (position) {
      // The menu must be visible before a native button can receive focus.
      menuRef.current?.querySelectorAll<HTMLButtonElement>('button')[initialIndex]?.focus()
    }
  }, [position, initialIndex])

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    let next: number
    switch (event.key) {
      case 'Escape':
        event.preventDefault()
        event.stopPropagation()
        onClose(true)
        return
      case 'Tab':
        // Restore the trigger before the browser moves to the next/previous tab stop.
        onClose(true)
        return
      case 'ArrowDown':
        next = (index + 1) % buttons.length
        break
      case 'ArrowUp':
        next = (index - 1 + buttons.length) % buttons.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = buttons.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    buttons[next]?.focus()
  }

  return createPortal(
    <div
      id={id}
      ref={menuRef}
      role="menu"
      aria-label="Task status"
      onKeyDown={handleKeyDown}
      className="status-menu glass-panel z-50 w-44 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain p-1 text-popover-foreground"
      style={{
        left: position?.left ?? 0,
        top: position?.top ?? 0,
        maxHeight: position?.maxHeight,
        visibility: position ? 'visible' : 'hidden'
      }}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="menuitemradio"
          aria-checked={value === option.value}
          tabIndex={-1}
          onClick={() => {
            onClose(true)
            onChange(option.value)
          }}
          className="flex min-h-8 w-full items-center gap-2 px-2 py-1 text-start text-xs hover:bg-muted focus-visible:bg-muted focus-visible:outline-offset-[-2px]"
        >
          <span
            className="glass-status min-w-0 wrap-anywhere rounded-full px-2 py-0.5"
            style={statusTint(option.bg, option.text)}
          >
            {option.label}
          </span>
          <SFSymbol
            name="checkmark"
            className={`ms-auto ${value === option.value ? '' : 'invisible'}`}
          />
        </button>
      ))}
    </div>,
    document.body
  )
}

function statusTint(bg: string, color: string): React.CSSProperties {
  return { '--status-tint': bg, '--status-ink': color } as React.CSSProperties
}

export function TaskStatusSelect({
  value,
  options,
  style,
  onChange
}: {
  value: string | null
  options: StatusOptionWithColor[]
  style: { bg: string; text: string }
  onChange: (value: string) => void
}): React.JSX.Element {
  const id = useId()
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [nativeOpen, setNativeOpen] = useState(false)
  const [initialIndex, setInitialIndex] = useState(0)
  const close = useCallback((restoreFocus = false): void => {
    setOpen(false)
    if (restoreFocus) anchor.current?.focus({ preventScroll: true })
  }, [])

  const show = async (index: number): Promise<void> => {
    const button = anchor.current
    if (!button || nativeOpen) return
    if (open) return close()
    setNativeOpen(true)
    const result = await presentPanel(button, {
      kind: 'status',
      anchor: panelAnchor(button),
      labels: options.map((option) => option.label),
      colors: options.map((option) => option.text),
      selected: options.findIndex((option) => option.value === value)
    })
    setNativeOpen(false)
    if (result === null) {
      setInitialIndex(index)
      setOpen(true)
    } else if (/^\d+$/.test(result)) {
      const option = options[Number(result)]
      if (option) onChange(option.value)
    }
  }

  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open || nativeOpen}
        aria-controls={open ? id : undefined}
        disabled={options.length === 0}
        onClick={() =>
          void show(
            Math.max(
              0,
              options.findIndex((option) => option.value === value)
            )
          )
        }
        onKeyDown={(event) => {
          if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault()
            void show(event.key === 'ArrowDown' ? 0 : options.length - 1)
          }
        }}
        className="glass-status flex h-6 min-w-0 max-w-full items-center gap-1 rounded-full px-2 text-xs font-medium"
        style={statusTint(style.bg, style.text)}
        title={`Click to change status: ${value || 'No status'}`}
      >
        <span className="truncate">{value || 'No status'}</span>
        <SFSymbol name="chevron.down" className="mx-0.5 [--icon-size:12px]" />
      </button>
      {open && (
        <StatusMenu
          id={id}
          anchor={anchor}
          options={options}
          value={value}
          initialIndex={initialIndex}
          onClose={close}
          onChange={onChange}
        />
      )}
    </>
  )
}
