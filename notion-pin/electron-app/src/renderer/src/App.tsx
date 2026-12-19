import { useEffect, useRef, useState, useCallback, useSyncExternalStore } from 'react'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { SFSymbol } from '@/components/ui/sf-symbol'
import { AppToast } from '@/components/AppToast'
import type { Toast } from '../../shared/toast'
import { OrbFace } from '@/components/OrbFace'
import { WINDOW_MORPH, collapsedFace } from '../../shared/squircle'

// Content fades out for this long before the window starts shrinking natively.
const COLLAPSE_LEAD_MS = 90

// Place the face artwork and its glass circle in the collapsed window, in percentages so
// page zoom keeps them aligned with the native glass mask.
const FACE = collapsedFace(WINDOW_MORPH.diameter)
const percent = (value: number): string => `${(value / WINDOW_MORPH.diameter) * 100}%`
const ORB_STYLE = {
  '--face-left': percent(FACE.artwork.left),
  '--face-width': percent(FACE.artwork.width),
  '--face-height': percent(FACE.artwork.height),
  '--glass-left': percent(FACE.glass.cx - FACE.glass.r),
  '--glass-top': percent(FACE.glass.cy - FACE.glass.r),
  '--glass-size': percent(FACE.glass.r * 2)
} as React.CSSProperties
import { TaskList } from '@/components/TaskList'
import { SettingsModal } from '@/components/SettingsModal'
import { useControlGlass } from '@/lib/controlGlass'
import { createWindowCollapse } from '@/lib/windowCollapse'

// 未连接状态组件 - 友好的引导 UI
interface NotConnectedStateProps {
  onOpenSettings: () => void
}

function NotConnectedState({ onOpenSettings }: NotConnectedStateProps): React.JSX.Element {
  return (
    <div className="state-screen">
      <div
        className="flex items-center justify-center w-14 h-14 shrink-0 rounded-full"
        style={{ background: 'rgba(115, 115, 115, 0.1)' }}
      >
        <SFSymbol name="powerplug" className="text-muted-foreground" />
      </div>
      <div className="text-center space-y-2">
        <h3 className="text-[15px] font-semibold text-foreground">Notion not connected</h3>
        <p className="text-[13px] text-muted-foreground">
          Add your Notion token and database to view tasks.
        </p>
      </div>
      <Button
        size="sm"
        className="glass-action glass-primary rounded-full min-h-9 max-w-full px-5 text-[13px] font-medium text-white"
        onClick={onOpenSettings}
      >
        Open Settings
      </Button>
    </div>
  )
}

// 创建 QueryClient
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: false
    }
  }
})

// Settings 状态类型
interface SettingsState {
  isTokenConfigured: boolean
  databaseId: string | null
  databaseUrl: string | null
  dataSourceId: string | null
  fieldMapping: import('../../preload').FieldMapping | null
}

function AppContent(): React.JSX.Element {
  const queryClient = useQueryClient()
  const [queryControls, setQueryControls] = useState<{
    refetch: () => Promise<unknown>
    isFetching: boolean
  } | null>(null)
  const handleQueryReady = useCallback(
    (controls: { refetch: () => Promise<unknown>; isFetching: boolean } | null) => {
      setQueryControls(controls)
    },
    []
  )
  const [toast, setToast] = useState<Toast | null>(null)
  const dismissToast = useCallback(() => setToast(null), [])
  const [windowCollapse] = useState(() =>
    createWindowCollapse(
      window.windowAPI,
      () => !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      () => setToast({ type: 'error', message: 'Could not resize the window. Try again.' }),
      COLLAPSE_LEAD_MS
    )
  )
  const isCollapsed = useSyncExternalStore(windowCollapse.subscribe, windowCollapse.getSnapshot)
  const phase = useSyncExternalStore(windowCollapse.subscribe, windowCollapse.getPhase)
  // The expanded size the panel keeps while the window shrinks to (or grows from) the circle,
  // so its layout is cropped rather than reflowed mid-animation.
  const [panelSize, setPanelSize] = useState<{ width: number; height: number } | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [settings, setSettings] = useState<SettingsState>({
    isTokenConfigured: false,
    databaseId: null,
    databaseUrl: null,
    dataSourceId: null,
    fieldMapping: null
  })
  // Settings Dialog state
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)

  useControlGlass(!isLoading && phase === 'expanded' && !isSettingsOpen, settings.isTokenConfigured)

  // 加载设置
  const loadSettings = useCallback(async () => {
    try {
      const data = await window.settingsAPI.load()
      setSettings(data)
      // 设置更改后清除 Notion 缓存和查询缓存
      await window.notionAPI.clearCache()
      queryClient.invalidateQueries({ queryKey: ['notion'] })
    } catch (err) {
      console.error('Failed to load settings:', err)
    }
  }, [queryClient])

  // 初始化：获取窗口状态和设置
  useEffect(() => {
    Promise.all([window.windowAPI.getWindowState(), window.settingsAPI.load()])
      .then(([windowState, settingsData]) => {
        if (windowState.expandedSize) setPanelSize(windowState.expandedSize)
        document.documentElement.toggleAttribute('data-native-orb', !!windowState.nativeOrb)
        windowCollapse.initialize(windowState.isCollapsed)
        setSettings(settingsData)
      })
      .catch((err) => {
        console.error('Failed to initialize app:', err)
        // 降级处理：使用默认值，允许用户继续操作
      })
      .finally(() => {
        setIsLoading(false) // 确保 loading 状态结束
      })
  }, [windowCollapse])

  // 收起前记住当前尺寸，收起/展开动画期间面板保持这个尺寸
  const handleCollapse = (): void => {
    // Only the expanded size is worth keeping; a reversal mid-collapse reuses it.
    if (!windowCollapse.getSnapshot()) {
      setPanelSize({ width: window.innerWidth, height: window.innerHeight })
    }
    setToast(null)
    void windowCollapse.toggle()
  }

  // 收起后的圆：单击展开，按住拖动移动窗口
  const orbDrag = useRef<{ x: number; y: number; moved: boolean } | null>(null)
  const orbDragged = useRef(false)
  const orbFeedback = (state: 'idle' | 'hover' | 'pressed'): void => {
    if (document.documentElement.hasAttribute('data-native-orb'))
      void window.windowAPI.orbFeedback?.(state).catch(() => false)
  }
  const handleOrbPointerDown = (event: React.PointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    orbFeedback('pressed')
    orbDrag.current = { x: event.screenX, y: event.screenY, moved: false }
  }
  const handleOrbPointerMove = (event: React.PointerEvent<HTMLButtonElement>): void => {
    const drag = orbDrag.current
    if (!drag) return
    const dx = event.screenX - drag.x
    const dy = event.screenY - drag.y
    // A few pixels of slack keeps a slightly shaky click a click.
    if (!drag.moved && Math.hypot(dx, dy) < 4) return
    drag.moved = true
    drag.x = event.screenX
    drag.y = event.screenY
    void window.windowAPI.moveBy(dx, dy)
  }
  const handleOrbPointerUp = (): void => {
    orbFeedback('idle')
    orbDragged.current = orbDrag.current?.moved ?? false
    orbDrag.current = null
  }
  const handleOrbClick = (): void => {
    if (orbDragged.current) {
      orbDragged.current = false
      return
    }
    void windowCollapse.toggle()
  }

  // 关闭
  const handleClose = (): void => {
    window.windowAPI.close()
  }

  // 刷新任务列表
  const handleRefresh = useCallback(async () => {
    if (!queryControls?.refetch) return
    try {
      await queryControls.refetch()
      setToast({ type: 'success', message: 'Tasks refreshed' })
    } catch (err) {
      const msg =
        err && typeof err === 'object' && 'userMessage' in err
          ? String((err as { userMessage: string }).userMessage)
          : 'Failed to refresh tasks'
      setToast({ type: 'error', message: msg })
    }
  }, [queryControls])

  // 关闭 Settings Dialog
  const handleCloseSettings = useCallback(() => {
    setIsSettingsOpen(false)
  }, [])

  // Settings 保存后刷新
  const handleSettingsSaved = useCallback(() => {
    loadSettings()
  }, [loadSettings])

  // 断开 Notion 连接后的处理
  const handleDisconnected = useCallback(async () => {
    // 1. 清除 Notion API 缓存
    await window.notionAPI.clearCache()
    // 2. 清除 React Query 缓存
    queryClient.clear()
    // 3. 重新加载设置（会更新 isTokenConfigured 为 false）
    await loadSettings()
    // 4. 显示成功 Toast
    setToast({ type: 'success', message: 'Notion disconnected' })
  }, [queryClient, loadSettings])

  const openingSettings = useRef(false)
  const handleOpenSettings = useCallback(async () => {
    if (openingSettings.current) return
    setToast(null)
    openingSettings.current = true
    document.documentElement.dataset.nativeSettings = 'true'
    try {
      const result = await window.windowAPI.openSettings?.()
      if (!result || result === 'unavailable') setIsSettingsOpen(true)
      else if (result === 'disconnected') await handleDisconnected()
      else if (result === 'saved') await loadSettings()
    } catch {
      setIsSettingsOpen(true)
    } finally {
      openingSettings.current = false
      delete document.documentElement.dataset.nativeSettings
    }
  }, [handleDisconnected, loadSettings])

  if (isLoading) {
    return <div className="h-full window-surface" />
  }

  return (
    <div
      className="relative h-screen w-full min-w-0 text-foreground overflow-hidden window-surface"
      data-phase={phase}
    >
      <div
        className="window-panel flex flex-col"
        data-phase={phase}
        inert={isCollapsed}
        style={
          panelSize
            ? ({
                '--panel-width': `${panelSize.width}px`,
                '--panel-height': `${panelSize.height}px`
              } as React.CSSProperties)
            : undefined
        }
      >
        {/* Header - 设计稿 .title-bar 48px */}
        <header
          className="window-header flex items-center justify-between gap-2 ps-4 pe-[14px] shrink-0"
          style={
            {
              WebkitAppRegion: 'drag'
            } as React.CSSProperties
          }
        >
          <span className="text-base font-semibold text-foreground">Nopin</span>

          {/* 28px glass controls with 8px spacing; aligned with the footer action. */}
          <div
            className="flex items-center gap-2"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            {settings.isTokenConfigured && (
              <Button
                variant="ghost"
                size="icon"
                data-window-action=""
                className="glass-circle size-7 rounded-full"
                onClick={handleRefresh}
                disabled={queryControls?.isFetching}
                title="Refresh"
                aria-label="Refresh"
              >
                <SFSymbol
                  name="arrow.clockwise"
                  className={queryControls?.isFetching ? 'motion-safe:animate-spin' : ''}
                />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              data-window-action=""
              className="glass-circle size-7 rounded-full"
              onClick={handleCollapse}
              aria-expanded={!isCollapsed}
              aria-controls="window-content"
              title="Collapse"
              aria-label="Collapse"
            >
              <SFSymbol name="chevron.up" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              data-window-action=""
              className="glass-circle size-7 rounded-full"
              onClick={handleClose}
              title="Close"
              aria-label="Close"
            >
              <SFSymbol name="xmark" />
            </Button>
          </div>
        </header>

        {/* Keep content mounted so reversing motion never resets list/scroll state. */}
        <main
          id="window-content"
          className="flex-1 min-h-0 flex flex-col overflow-hidden window-content"
          data-collapsed={isCollapsed}
          inert={isCollapsed}
          aria-hidden={isCollapsed}
        >
          {/* 未连接状态 - 友好的引导 UI */}
          {!settings.isTokenConfigured ? (
            <div className="state-scroll flex-1 min-h-0 overflow-y-auto px-4">
              <NotConnectedState onOpenSettings={handleOpenSettings} />
            </div>
          ) : (
            /* 任务列表 - 已配置时显示 */
            <div className="flex-1 overflow-hidden">
              <TaskList
                isConfigured={settings.isTokenConfigured}
                fieldMapping={settings.fieldMapping}
                onOpenSettings={handleOpenSettings}
                onQueryReady={handleQueryReady}
                onToast={setToast}
              />
            </div>
          )}

          <AppToast toast={toast} onDismiss={dismissToast} />
        </main>

        {/* Settings Dialog */}
        <SettingsModal
          isOpen={isSettingsOpen}
          onClose={handleCloseSettings}
          onSaved={handleSettingsSaved}
          onDisconnected={handleDisconnected}
          initialDatabaseUrl={settings.databaseUrl || undefined}
          initialFieldMapping={settings.fieldMapping}
          initialDataSourceId={settings.dataSourceId}
          isTokenConfigured={settings.isTokenConfigured}
        />
      </div>

      {/* 收起后的圆：位于窗口右上角，单击展开，拖动移动 */}
      <button
        type="button"
        className="window-orb"
        style={ORB_STYLE}
        inert={!isCollapsed}
        aria-expanded={!isCollapsed}
        aria-controls="window-content"
        aria-label="Expand Nopin"
        title="Expand"
        onPointerEnter={() => orbFeedback('hover')}
        onPointerLeave={() => orbFeedback('idle')}
        onPointerDown={handleOrbPointerDown}
        onPointerMove={handleOrbPointerMove}
        onPointerUp={handleOrbPointerUp}
        onPointerCancel={handleOrbPointerUp}
        onClick={handleOrbClick}
      >
        <span className="window-orb-art" aria-hidden="true">
          <span className="window-orb-glass" />
          <OrbFace className="window-orb-layers" />
        </span>
      </button>
    </div>
  )
}

// 包装 QueryClientProvider
function App(): React.JSX.Element {
  return (
    <QueryClientProvider client={queryClient}>
      <AppContent />
    </QueryClientProvider>
  )
}

export default App
