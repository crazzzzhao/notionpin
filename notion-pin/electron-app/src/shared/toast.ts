export interface Toast {
  type: 'success' | 'error'
  message: string
}

export function isToast(value: unknown): value is Toast {
  if (!value || typeof value !== 'object') return false
  const { type, message } = value as Partial<Toast>
  return (
    (type === 'success' || type === 'error') &&
    typeof message === 'string' &&
    message.length <= 512 &&
    message.trim().length > 0
  )
}
