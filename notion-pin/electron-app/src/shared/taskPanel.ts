import { parseNotionDate } from './date'
import { glassBounds, type WindowBounds } from './windowState'

export type TaskPanelRequest =
  | { kind: 'status'; anchor: WindowBounds; labels: string[]; colors?: string[]; selected: number }
  | { kind: 'date'; anchor: WindowBounds; date: string }
  | { kind: 'disconnect' }

// Only send labels, a local calendar day, and geometry to AppKit. Never pass
// credentials, task records, or renderer-supplied confirmation text.
export function parseTaskPanel(input: unknown, zoom: number): TaskPanelRequest {
  if (!input || typeof input !== 'object') throw new Error('Invalid panel request')
  const request = input as TaskPanelRequest
  if (request.kind === 'disconnect') return { kind: 'disconnect' }
  const anchor = glassBounds(request.anchor, zoom)
  if (request.kind === 'status') {
    const { labels, colors, selected } = request
    if (
      Array.isArray(labels) &&
      labels.length > 0 &&
      labels.length <= 1000 &&
      labels.every(
        (label) => typeof label === 'string' && label.length > 0 && label.length <= 2000
      ) &&
      (colors === undefined ||
        (Array.isArray(colors) &&
          colors.length === labels.length &&
          colors.every((color) => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)))) &&
      Number.isInteger(selected) &&
      selected >= -1 &&
      selected < labels.length
    ) {
      return { kind: 'status', anchor, labels, colors, selected }
    }
  }
  if (request.kind === 'date') {
    const { date } = request
    if (
      date === '' ||
      (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && parseNotionDate(date))
    ) {
      return { kind: 'date', anchor, date }
    }
  }
  throw new Error('Invalid panel request')
}
