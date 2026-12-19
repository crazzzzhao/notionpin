import { describe, expect, it, vi } from 'vitest'
import { settingsFields, showNativeSettings } from './nativeSettings'

const properties = [
  { id: 'name', name: 'Name', type: 'title' },
  { id: 'detail', name: 'Description', type: 'rich_text' },
  { id: 'status', name: 'State', type: 'status' },
  { id: 'tag', name: 'Tag', type: 'select' },
  { id: 'date', name: 'Deadline', type: 'date' }
]
const mapping = { textPropertyId: 'detail', statusPropertyId: 'status', timePropertyId: 'date' }
function session(): {
  services: Parameters<typeof showNativeSettings>[2]
  result: ReturnType<typeof showNativeSettings>
  updateSettings: (data: object) => boolean
  send: (event: object) => Promise<void>
} {
  let emit: (raw: string | null) => void
  const updateSettings = vi.fn(() => true)
  const shape = {
    openSettings: (_initial: object, callback: typeof emit) => {
      emit = callback
      return true
    },
    updateSettings,
    dismissPanel: vi.fn()
  }
  const services = {
    verify: vi.fn(async () => ({ success: true })),
    schema: async () => ({ success: true, properties }),
    selection: () => mapping,
    save: vi.fn(async () => ({ success: true })),
    disconnect: vi.fn(),
    setDarkMode: vi.fn()
  }
  const result = showNativeSettings(shape, { configured: false, url: '' }, services)
  return {
    services,
    result,
    updateSettings,
    send: async (event: object) => {
      emit(JSON.stringify(event))
      await Promise.resolve()
    }
  }
}

describe('AppKit settings', () => {
  it('applies both switch states without submitting or saving the Notion form', async () => {
    const { services, result, send, updateSettings } = session()
    await send({ action: 'appearance', darkMode: true })
    await send({ action: 'appearance', darkMode: false })
    await send({ action: 'appearance', darkMode: 'false' })
    await send({ action: 'close' })
    await send({ action: 'appearance', darkMode: true })
    expect(services.setDarkMode).toHaveBeenCalledTimes(2)
    expect(services.setDarkMode).toHaveBeenNthCalledWith(1, true)
    expect(services.setDarkMode).toHaveBeenNthCalledWith(2, false)
    expect(services.verify).not.toHaveBeenCalled()
    expect(services.save).not.toHaveBeenCalled()
    expect(updateSettings).not.toHaveBeenCalled()
    expect(await result).toBe('close')
  })
  it('matches by property ID and restricts fields to compatible types', () => {
    const fields = settingsFields(properties, mapping)
    expect(fields.textPropertyId.map((p) => p.selected)).toEqual([false, true])
    expect(fields.statusPropertyId.map((p) => p.id)).toEqual(['status'])
    expect(fields.timePropertyId.map((p) => p.id)).toEqual(['date'])
  })
  it('keeps credentials out of UI responses and saves the selected mapping', async () => {
    const { services, result, send, updateSettings } = session()
    await send({ action: 'verify', token: 'example', databaseUrl: 'example-url' })
    expect(updateSettings).toHaveBeenCalledWith({ action: 'verify' })
    await send({ action: 'schema' })
    expect(updateSettings).toHaveBeenCalledWith({
      action: 'schema',
      fields: settingsFields(properties, mapping)
    })
    await send({ action: 'mapping', mapping })
    expect(services.save).toHaveBeenCalledWith(mapping)
    await send({ action: 'close' })
    expect(await result).toBe('saved')
  })
  it('ignores late events after cancelling', async () => {
    const { services, result, send } = session()
    await send({ action: 'close' })
    await send({ action: 'disconnect' })
    expect(await result).toBe('close')
    expect(services.disconnect).not.toHaveBeenCalled()
    expect(services.verify).not.toHaveBeenCalled()
  })
})
