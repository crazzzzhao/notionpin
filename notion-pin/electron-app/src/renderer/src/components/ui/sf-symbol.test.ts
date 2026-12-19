import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SFSymbol, SymbolStyles } from './sf-symbol'

afterEach(() => vi.unstubAllGlobals())

describe('SFSymbol', () => {
  it('shares the native mask across rows and keeps icons decorative', () => {
    const image = 'data:image/png;base64,AAAA'
    vi.stubGlobal('window', { windowAPI: { symbols: { 'chevron.down': image } } })
    const styles = renderToStaticMarkup(createElement(SymbolStyles))
    const icon = renderToStaticMarkup(createElement(SFSymbol, { name: 'chevron.down' }))
    expect(styles).toContain('[data-sf-symbol="chevron.down"]')
    expect(styles).toContain(image)
    expect(icon).toContain('data-sf-symbol="chevron.down"')
    expect(icon).toContain('aria-hidden="true"')
    expect(icon).not.toContain(image)
  })

  it('keeps a readable label in the same box without a second icon library', () => {
    vi.stubGlobal('window', { windowAPI: { symbols: {} } })
    const icon = renderToStaticMarkup(createElement(SFSymbol, { name: 'checkmark' }))
    expect(icon).toContain('data-icon-text="✓"')
    expect(icon).toContain('class="app-icon"')
    expect(icon).not.toContain('data-sf-symbol')
    expect(icon).toContain('aria-hidden="true"')
  })
})
