import { describe, expect, it } from 'vitest'
import { parseCollapseRequest, glassBounds } from './windowState'

describe('window collapse IPC validation', () => {
  it('accepts explicit states and reduced-motion options', () => {
    expect(parseCollapseRequest(true, undefined)).toEqual({ collapsed: true, animate: true })
    expect(parseCollapseRequest(false, { animate: false })).toEqual({
      collapsed: false,
      animate: false
    })
  })

  it('rejects malformed states and options', () => {
    for (const collapsed of [null, undefined, 0, 'false', {}]) {
      expect(() => parseCollapseRequest(collapsed, undefined)).toThrow('Invalid window transition')
    }
    for (const options of [null, [], 'false', { animate: 'no' }, { duration: 300 }]) {
      expect(() => parseCollapseRequest(true, options)).toThrow('Invalid window transition')
    }
  })
})

describe('native tab lens', () => {
  it('converts CSS pixels to AppKit points at the page zoom', () => {
    expect(glassBounds({ x: 20, y: 60, width: 100, height: 32 }, 1.25)).toEqual({
      x: 25,
      y: 75,
      width: 125,
      height: 40
    })
  })
  it('rejects invalid sizes and coordinates before native layout', () => {
    const valid = { x: 0, y: 0, width: 80, height: 32 }
    for (const rect of [
      null,
      {},
      { ...valid, width: 0 },
      { ...valid, height: -1 },
      { ...valid, x: NaN },
      { ...valid, y: Infinity },
      { ...valid, width: 1e8 }
    ]) {
      expect(() => glassBounds(rect, 1)).toThrow()
    }
  })
})
