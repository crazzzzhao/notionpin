import type { TaskPanelRequest } from '../shared/taskPanel'
import type { Toast } from '../shared/toast'
import { contextBridge, ipcRenderer, nativeImage } from 'electron'
import { loadSymbols } from './symbols'
import type { StatusFilterKey } from '../shared/statusFilters'
import type { WindowBounds, WindowTransitionOptions } from '../shared/windowState'
export type { StatusFilterKey } from '../shared/statusFilters'

// macOS doesn't emit Electron's accent-color-changed event. Re-read the
// system palette when returning from System Settings, including after sleep.
if (process.platform === 'darwin') {
  const syncControlColors = async (): Promise<void> => {
    const root = document.documentElement
    if (!root) return
    root.toggleAttribute('data-inactive', !document.hasFocus())
    const colors = await ipcRenderer.invoke('window:controlColors').catch(() => null)
    if (!colors) return
    const style = root.style
    style.setProperty('--system-accent', colors.accent)
    style.setProperty('--system-focus', colors.focus)
    // Light accents (especially yellow) need dark button text.
    const rgb = Number.parseInt(colors.accent.slice(1, 7), 16)
    const luma = 0.299 * (rgb >> 16) + 0.587 * ((rgb >> 8) & 255) + 0.114 * (rgb & 255)
    style.setProperty('--system-accent-label', luma > 150 ? 'black' : 'white')
  }
  document.addEventListener('DOMContentLoaded', syncControlColors, { once: true })
  window.addEventListener('focus', syncControlColors)
  window.addEventListener('blur', () =>
    document.documentElement?.toggleAttribute('data-inactive', true)
  )
}

// Window 控制 API
const windowAPI = {
  symbols:
    process.platform === 'darwin'
      ? loadSymbols((name, options) => nativeImage.createFromNamedImage(name, options))
      : {},
  openSettings: () => ipcRenderer.invoke('settings:openNative'),
  setToast: (toast: Toast | null): Promise<boolean> => ipcRenderer.invoke('window:setToast', toast),
  taskPanel: (request: TaskPanelRequest): Promise<string | null> =>
    ipcRenderer.invoke('window:taskPanel', request),
  setControlGlass: (rects: WindowBounds[]): Promise<boolean> =>
    ipcRenderer.invoke('window:setControlGlass', rects),
  setTabGlass: (rect: WindowBounds | null, animate: boolean): Promise<boolean> =>
    ipcRenderer.invoke('window:setTabGlass', rect, animate),
  // Request an explicit state; content motion never gates the native resize.
  setCollapsed: async (collapsed: boolean, options?: WindowTransitionOptions): Promise<boolean> => {
    const result = await ipcRenderer.invoke('window:setCollapsed', collapsed, options)
    document.documentElement.toggleAttribute('data-native-orb', result.nativeOrb)
    return result.isCollapsed
  },
  orbFeedback: (state: 'idle' | 'hover' | 'pressed'): Promise<boolean> =>
    ipcRenderer.invoke('window:orbFeedback', state),

  // 获取窗口状态
  getWindowState: (): Promise<{
    isCollapsed: boolean
    bounds: { x: number; y: number; width: number; height: number } | null
    expandedSize?: { width: number; height: number }
    liquidGlass?: boolean
    nativeOrb?: boolean
  }> => ipcRenderer.invoke('window:getState'),

  // 拖动收起后的圆
  moveBy: (dx: number, dy: number): Promise<void> => ipcRenderer.invoke('window:moveBy', dx, dy),

  // 关闭窗口
  close: (): Promise<void> => ipcRenderer.invoke('window:close'),

  // 最小化窗口
  minimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),

  // 调整窗口大小（width, height）
  resize: (width: number, height: number): Promise<void> =>
    ipcRenderer.invoke('window:resize', width, height),

  // 安全打开外部链接（仅允许 notion.so 域名）
  openExternal: (url: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('shell:openExternal', url)
}

// 字段映射类型（供 renderer 导入）
export interface FieldMapping {
  textPropertyId: string | null
  statusPropertyId: string | null
  timePropertyId: string | null
  boundDataSourceId?: string | null
}

// 属性 schema 类型
export interface PropertySchema {
  id: string
  name: string
  type: string
  options?: Array<{ id: string; name: string; color: string }>
}

// Settings API - token 永远不暴露给 renderer
const settingsAPI = {
  // 加载设置（不返回 token 明文）
  load: (): Promise<{
    isTokenConfigured: boolean
    databaseId: string | null
    databaseUrl: string | null
    dataSourceId: string | null
    fieldMapping: FieldMapping | null
  }> => ipcRenderer.invoke('settings:load'),

  // 清除设置
  clear: (): Promise<{ success: boolean }> => ipcRenderer.invoke('settings:clear')
}

// Notion API - 所有请求通过 main process 处理，token 安全
export interface NotionTask {
  id: string
  title: string
  status: string | null
  due: string | null
  url: string
  lastEditedTime: string
}

export interface NotionError {
  code: string
  message: string
  userMessage: string
  retryAfter?: number
}

export interface StatusOption {
  id: string
  name: string
  color: string
}

// 属性更新类型
export interface PropertyUpdate {
  field: 'title' | 'status' | 'due'
  value: string | null
}

const notionAPI = {
  // 测试连接（Save & Verify）
  testConnection: (data: {
    token: string
    databaseUrl: string
  }): Promise<{
    success: boolean
    databaseId?: string
    dataSourceId?: string
    propertyCount?: number
    error?: NotionError
  }> => ipcRenderer.invoke('notion:testConnection', data),

  // 获取 Schema（用于字段映射）
  getSchema: (): Promise<{
    success: boolean
    dataSourceId?: string
    properties?: PropertySchema[]
    error?: NotionError
  }> => ipcRenderer.invoke('notion:getSchema'),

  // 保存字段映射
  saveFieldMapping: (mapping: FieldMapping): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('notion:saveFieldMapping', mapping),

  // 查询任务列表（支持 filter 和分页）
  queryTasks: (options?: {
    statusFilter?: StatusFilterKey
    cursor?: string
  }): Promise<{
    success: boolean
    tasks?: NotionTask[]
    hasMore?: boolean
    nextCursor?: string | null
    totalFetched?: number
    error?: NotionError
  }> => ipcRenderer.invoke('notion:queryTasks', options),

  // 更新任务（Title/Status/Due）
  updateTask: (options: {
    pageId: string
    updates: PropertyUpdate[]
  }): Promise<{
    success: boolean
    error?: NotionError
  }> => ipcRenderer.invoke('notion:updateTask', options),

  // 清除缓存
  clearCache: (): Promise<{ success: boolean }> => ipcRenderer.invoke('notion:clearCache')
}

// Use `contextBridge` APIs to expose Electron APIs to renderer
// Context isolation is always enabled for security
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('windowAPI', windowAPI)
    contextBridge.exposeInMainWorld('settingsAPI', settingsAPI)
    contextBridge.exposeInMainWorld('notionAPI', notionAPI)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.windowAPI = windowAPI
  // @ts-ignore (define in dts)
  window.settingsAPI = settingsAPI
  // @ts-ignore (define in dts)
  window.notionAPI = notionAPI
}
