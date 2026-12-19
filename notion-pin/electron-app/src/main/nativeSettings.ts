import type { WindowShape } from './windowShape'

interface Field {
  id: string
  name: string
  type: string
}

type Mapping = {
  textPropertyId: string | null
  statusPropertyId: string | null
  timePropertyId: string | null
}

type Options = { id: string; name: string; selected: boolean }[]
export function settingsFields(
  properties: Field[],
  selected: Mapping
): Record<keyof Mapping, Options> {
  const options = (id: string | null, ...types: string[]): Options =>
    properties
      .filter((p) => types.includes(p.type))
      .map((p) => ({ id: p.id, name: p.name, selected: id === p.id }))
  return {
    textPropertyId: options(selected.textPropertyId, 'title', 'rich_text'),
    statusPropertyId: options(selected.statusPropertyId, 'status'),
    timePropertyId: options(selected.timePropertyId, 'date')
  }
}

interface SettingsServices {
  verify: (data: unknown) => Promise<{ success: boolean; error?: { userMessage: string } }>
  schema: () => Promise<{ success: boolean; properties?: Field[]; error?: { userMessage: string } }>
  selection: (properties: Field[]) => Mapping
  save: (mapping: unknown) => Promise<{ success: boolean; error?: string }>
  disconnect: () => void
  setDarkMode: (enabled: boolean) => void
}

export type SettingsResult = 'unavailable' | 'close' | 'saved' | 'disconnected'

// Credentials only travel from the native secure field to the main process.
// Renderer IPC receives just the final outcome, never a token or the form events.
export function showNativeSettings(
  shape: Pick<WindowShape, 'openSettings' | 'updateSettings' | 'dismissPanel'>,
  initial: { configured: boolean; url: string },
  services: SettingsServices
): Promise<SettingsResult> {
  return new Promise((resolve) => {
    let outcome: SettingsResult = 'close'
    let closed = false
    const handle = async (raw: string | null): Promise<void> => {
      if (closed) return
      const event = raw ? JSON.parse(raw) : { action: 'unavailable' }
      const { action } = event
      if (action === 'close' || action === 'unavailable') {
        closed = true
        resolve(action === 'unavailable' ? 'unavailable' : outcome)
        return
      }
      const reply = (data: object): void => {
        if (!closed && !shape.updateSettings({ action, ...data })) shape.dismissPanel()
      }
      // Appearance is an immediate app preference, independent of the Notion form.
      if (action === 'appearance') {
        if (typeof event.darkMode !== 'boolean') return
        try {
          services.setDarkMode(event.darkMode)
        } catch {
          reply({ error: 'Could not save the appearance setting.' })
        }
        return
      }
      try {
        if (action === 'verify') {
          const result = await services.verify({
            token: event.token,
            databaseUrl: event.databaseUrl
          })
          if (!result.success)
            return reply({ error: result.error?.userMessage || 'Verification failed.' })
          outcome = 'saved'
        } else if (action === 'schema') {
          const result = await services.schema()
          if (!result.success || !result.properties)
            return reply({ error: result.error?.userMessage || 'Unable to load fields.' })
          return reply({
            fields: settingsFields(result.properties, services.selection(result.properties))
          })
        } else if (action === 'mapping') {
          const result = await services.save(event.mapping)
          if (!result.success) return reply({ error: result.error || 'Unable to save mapping.' })
          outcome = 'saved'
        } else if (action === 'disconnect') {
          services.disconnect()
          outcome = 'disconnected'
        } else return reply({ error: 'Unexpected settings action.' })
        reply({})
      } catch {
        reply({ error: 'Unable to complete the request. Try again.' })
      }
    }
    const started = shape.openSettings(initial, (raw) => {
      void handle(raw).catch(() => {
        closed = true
        shape.dismissPanel()
        resolve(outcome)
      })
    })
    if (!started) resolve('unavailable')
  })
}
