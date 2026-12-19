import { describe, expect, it } from 'vitest'
import { parseTaskPanel } from './taskPanel'

const anchor = { x: 10, y: 80, width: 96, height: 24 }

describe('AppKit task panel requests', () => {
  it('keeps multilingual labels and converts scrolled viewport coordinates once', () => {
    const menu = { kind: 'status', selected: 1, labels: ['A & B', '进行中'], anchor }
    expect(parseTaskPanel(menu, 1.25)).toEqual({
      ...menu,
      anchor: { x: 12.5, y: 100, width: 120, height: 30 }
    })
    expect(parseTaskPanel({ ...menu, selected: -1 }, 1)).toMatchObject({ selected: -1 })
  })
  it('accepts an unset day or a valid local leap day', () => {
    for (const date of ['', '2028-02-29']) {
      const panel = { kind: 'date', anchor, date }
      expect(parseTaskPanel(panel, 1)).toEqual(panel)
    }
  })
  it('rejects invalid anchors, indexes, labels and ambiguous dates', () => {
    for (const request of [
      null,
      { kind: 'unknown', anchor },
      { kind: 'status', anchor, labels: [], selected: -1 },
      { kind: 'status', anchor, labels: ['Todo'], colors: ['not a color'], selected: 0 },
      { kind: 'status', anchor, labels: [true], selected: 0 },
      { kind: 'status', anchor, labels: ['Done'], selected: 1 },
      { kind: 'date', anchor: { ...anchor, x: Infinity }, date: '' },
      { kind: 'date', anchor, date: '2027-02-29' },
      { kind: 'date', anchor, date: '2026-03-01T00:00:00Z' }
    ])
      expect(() => parseTaskPanel(request, 1)).toThrow()
  })
  it('never allows the renderer to customize the disconnect prompt', () => {
    expect(parseTaskPanel({ kind: 'disconnect', title: 'Other' }, 1)).toEqual({
      kind: 'disconnect'
    })
  })
})
