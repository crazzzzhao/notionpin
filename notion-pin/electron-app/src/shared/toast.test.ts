import { describe, expect, it } from 'vitest'
import { isToast } from './toast'

describe('native toast requests', () => {
  it('allows only success or error messages with bounded text', () => {
    expect(isToast({ type: 'success', message: 'Tasks refreshed' })).toBe(true)
    expect(isToast({ type: 'error', message: 'x'.repeat(512) })).toBe(true)
    expect(isToast({ type: 'info', message: 'Tasks refreshed' })).toBe(false)
    for (const message of [null, 42, {}, '', '   ', 'x'.repeat(513)]) {
      expect(isToast({ type: 'error', message })).toBe(false)
    }
    expect(isToast(null)).toBe(false)
  })
})
