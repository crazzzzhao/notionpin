import type { CSSProperties } from 'react'
import type { SymbolName } from '../../../../preload/symbols'

// Short text keeps actions available in a browser preview or if the OS
// cannot supply a symbol. Buttons retain their full accessible names.
const textFallback: Record<SymbolName, string> = {
  'square.grid.2x2': 'All',
  'circle.dashed': 'To',
  alarm: 'IP',
  'clock.badge.checkmark': 'OK',
  'arrow.clockwise': '↻',
  'chevron.up': '⌃',
  'chevron.down': '⌄',
  'chevron.left': '‹',
  'chevron.right': '›',
  xmark: '×',
  checkmark: '✓',
  'arrow.up.right': '↗',
  'slider.horizontal.3': '…',
  'checkmark.circle': 'OK',
  'xmark.circle': '×',
  'exclamationmark.circle': '!',
  'exclamationmark.triangle': '!',
  'arrow.triangle.2.circlepath': '…',
  tray: '–',
  powerplug: '!',
  'minus.circle': '−',
  eye: 'Aa',
  'eye.slash': '••',
  'doc.on.doc': 'CP',
  textformat: 'T',
  calendar: '31',
  lightbulb: 'i',
  stopwatch: 's'
}

// Share a single mask rule per symbol, even in lists with hundreds of rows.
export function SymbolStyles(): React.JSX.Element {
  const rules = Object.entries(window.windowAPI?.symbols ?? {}).map(
    ([name, url]) => `[data-sf-symbol="${name}"] { mask-image: url("${url}"); }`
  )
  return <style>{rules.join('\n')}</style>
}

interface SymbolProps {
  name: SymbolName
  className?: string
  style?: Pick<CSSProperties, 'color'>
}

export function SFSymbol({ name, className = '', style }: SymbolProps): React.JSX.Element {
  const available = window.windowAPI?.symbols?.[name]
  return (
    <span
      aria-hidden="true"
      data-sf-symbol={available ? name : undefined}
      data-icon-text={available ? undefined : textFallback[name]}
      className={`app-icon ${className}`.trim()}
      style={style}
    />
  )
}
