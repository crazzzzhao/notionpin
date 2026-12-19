import { useEffect, useState } from 'react'
import type { Toast } from '../../../shared/toast'
import { SFSymbol } from '@/components/ui/sf-symbol'

interface AppToastProps {
  toast: Toast | null
  onDismiss: () => void
}

// One timer for both presentations. A new result replaces the previous one,
// including consecutive refreshes with the same message.
export function AppToast({ toast, onDismiss }: AppToastProps): React.JSX.Element {
  const [fallback, setFallback] = useState<Toast | null>(null)
  useEffect(() => {
    if (!toast) return
    const native = window.windowAPI.setToast
    let version = 0
    let scale = 0
    const sync = (): void => {
      // AppKit already tracks window resizing. Only page zoom needs a new scale.
      if (scale === window.devicePixelRatio) return
      scale = window.devicePixelRatio
      const request = ++version
      void Promise.resolve(native?.(toast))
        .catch(() => false)
        .then((shown) => {
          if (request === version) setFallback(shown ? null : toast)
        })
    }
    sync()
    window.addEventListener('resize', sync)
    const timer = setTimeout(onDismiss, 3000)
    return () => {
      version++
      window.removeEventListener('resize', sync)
      clearTimeout(timer)
      void native?.(null).catch(() => {})
    }
  }, [toast, onDismiss])

  const success = toast?.type === 'success'
  return (
    <>
      <span role="status" aria-atomic="true" className="sr-only">
        {toast?.message}
      </span>
      {toast && toast === fallback && (
        <div
          aria-hidden="true"
          className="app-toast fixed bottom-[60px] inset-x-4 mx-auto w-fit max-w-[calc(100vw_-_32px)] z-40 flex items-center text-[13px] font-medium"
        >
          <SFSymbol
            name={success ? 'checkmark.circle' : 'xmark.circle'}
            className={success ? 'text-[#248a3d] dark:text-[#30d158]' : 'text-destructive'}
          />
          <span className="min-w-0">{toast.message}</span>
        </div>
      )}
    </>
  )
}
