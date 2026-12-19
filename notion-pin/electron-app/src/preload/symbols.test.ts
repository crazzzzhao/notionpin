import { describe, expect, it, vi } from 'vitest'
import { loadSymbols, type SymbolSource } from './symbols'

function symbol(name: string, width = 80, height = 80): SymbolSource {
  const image = { isEmpty: () => !name, toDataURL: () => 'data:image/png;base64,' + btoa(name) }
  return {
    ...image,
    getSize: () => ({ width, height }),
    crop: vi.fn(() => image)
  }
}

describe('SF Symbols preload', () => {
  it('looks up each primary symbol once and skips alternatives when available', () => {
    const calls: string[] = []
    const images = loadSymbols((name) => {
      calls.push(name)
      return symbol(name)
    })
    expect(calls).toEqual(Object.keys(images))
    expect(images['clock.badge.checkmark']).toBe(symbol('clock.badge.checkmark').toDataURL())
    expect(calls).not.toContain('gearshape')
  })

  it('uses an older symbol on empty images or errors, independently for each icon', () => {
    const checkmark = symbol('checkmark.circle')
    const images = loadSymbols((name) => {
      if (name === 'clock.badge.checkmark') return symbol('')
      if (name === 'checkmark.circle') return checkmark
      if (name === 'slider.horizontal.3' || name === 'eye') throw new Error('unavailable')
      if (name === 'tray') return { ...symbol(name), toDataURL: () => 'data:image/png;base64,' }
      return symbol(name)
    })
    expect(images['clock.badge.checkmark']).toBe(images['checkmark.circle'])
    expect(checkmark.crop).not.toHaveBeenCalled()
    expect(images['slider.horizontal.3']).toBe(symbol('gearshape').toDataURL())
    expect(images.eye).toBeUndefined()
    expect(images.tray).toBeUndefined()
    expect(images['eye.slash']).toBe(symbol('eye.slash').toDataURL())
  })

  it('reduces padding on the wide Done clock without moving the adjacent alarm', () => {
    const done = symbol('clock.badge.checkmark', 87, 82)
    const alarm = symbol('alarm', 72, 77)
    loadSymbols((name) => {
      if (name === 'clock.badge.checkmark') return done
      if (name === 'alarm') return alarm
      return symbol(name)
    })
    expect(done.crop).toHaveBeenCalledWith({ x: 4, y: 4, width: 79, height: 74 })
    expect(alarm.crop).not.toHaveBeenCalled()
  })

  it('balances refresh and the All grid without shifting the centre or trimming a fallback', () => {
    const refresh = symbol('arrow.clockwise', 69, 81)
    const grid = symbol('square.grid.2x2', 73, 69)
    const circle = symbol('circle')
    loadSymbols((name) => {
      if (name === 'arrow.clockwise') return refresh
      if (name === 'square.grid.2x2') return grid
      if (name === 'circle.dashed') return symbol('')
      if (name === 'circle') return circle
      return symbol(name)
    })
    expect(refresh.crop).toHaveBeenCalledWith({ x: 5, y: 5, width: 59, height: 71 })
    expect(grid.crop).toHaveBeenCalledWith({ x: 2, y: 2, width: 69, height: 65 })
    expect(circle.crop).not.toHaveBeenCalled()
  })

  it('leaves all icons to the renderer fallback if native images are unavailable', () => {
    expect(
      loadSymbols(() => {
        throw new Error('nativeImage unavailable')
      })
    ).toEqual({})
  })
})
