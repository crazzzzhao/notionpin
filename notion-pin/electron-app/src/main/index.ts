import {
  app,
  shell,
  BrowserWindow,
  ipcMain,
  nativeTheme,
  screen,
  safeStorage,
  systemPreferences
} from 'electron'
import type { IpcMainInvokeEvent } from 'electron'
import { join } from 'path'
import { pathToFileURL } from 'node:url'
import { optimizer, is } from '@electron-toolkit/utils'
import { prepareLocalConfig } from './configMigration'
import { createWindowShape, loadWindowShape, type WindowShape } from './windowShape'
import { isToast } from '../shared/toast'
import { showNativeSettings } from './nativeSettings'
import { parseTaskPanel } from '../shared/taskPanel'
import { parseCollapseRequest, glassBounds } from '../shared/windowState'
import {
  COLLAPSED_SIZE,
  collapsedBounds,
  DEFAULT_EXPANDED_HEIGHT,
  normalizeExpandedHeight,
  normalizeExpandedWidth,
  WindowStateController
} from './windowState'
import {
  isAllowedNotionUrl,
  isFieldMappingCompatible,
  isValidFieldMapping,
  isValidNotionToken,
  isValidQueryTasksInput,
  isValidSettingsInput,
  isValidUpdateTaskInput,
  isTrustedRendererUrl,
  normalizeWindowSize,
  parseDatabaseId
} from '../shared/validation'
import {
  getNotionService,
  clearNotionServiceCache,
  type NotionTask,
  type NotionError,
  type UpdateTaskResult,
  type PropertySchema
} from './services/notionService'

// 窗口常量 - 默认宽 400px，最小宽 400px，可左右拖拽调整
const WINDOW_WIDTH = 400
const WINDOW_MIN_WIDTH = 400
const WINDOW_MIN_HEIGHT = 52
// Collapse/expand frame animation; under 300ms per the motion guidelines.
const WINDOW_FRAME_ANIMATION_MS = 280
// Fade the expanded window's vibrancy when the orb takes over.
const EXPANDED_MATERIAL = 'sidebar'
const COLLAPSED_MATERIAL = 'none'

const APPLICATION_NAME = 'Nopin'
const LEGACY_SAFE_STORAGE_NAME = 'electron-app'
const requestedUserDataPath = app.getPath('userData')

// macOS safeStorage derives its Keychain identity from the application name.
// Start with the legacy identity so an existing encrypted token remains usable,
// while keeping runtime data in Nopin's renamed directory.
app.setName(LEGACY_SAFE_STORAGE_NAME)
if (!app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', join(app.getPath('appData'), APPLICATION_NAME))
} else {
  app.setPath('userData', requestedUserDataPath)
}

// ========== 字段映射类型 ==========

/**
 * 字段映射 - 用 propertyId 存储
 * UI 名称: Text (Task name) / Status / Time
 * Notion 类型: title|rich_text / status / date
 */
interface FieldMapping {
  textPropertyId: string | null // UI: Text, Notion: title 或 rich_text
  statusPropertyId: string | null // UI: Status, Notion: status only
  timePropertyId: string | null // UI: Time, Notion: date
  boundDataSourceId?: string | null // 绑定的 dataSourceId
}

type MappingStatus = 'valid' | 'invalid' | 'incomplete' | 'not_configured'

// 持久化存储
interface StoreSchema {
  windowBounds: { x: number; y: number; width: number; height: number } | null
  isCollapsed: boolean
  expandedHeight: number
  expandedWidth?: number
  darkMode?: boolean
  // Settings - token 加密存储
  encryptedToken: string | null
  databaseId: string | null
  databaseUrl: string | null
  // Data source ID (API 2025-09-03)
  dataSourceId: string | null
  // 字段映射
  fieldMapping: FieldMapping | null
}

/**
 * 从 schema 自动检测字段映射
 * 规则:
 * - Text: 优先 title，否则第一个 rich_text
 * - Status: 第一个 status（只允许 status，不允许 select）
 * - Time: 优先 date 且 name 包含 start/begin，否则第一个 date
 */
function autoDetectFieldMapping(
  properties: PropertySchema[],
  dataSourceId: string | null
): FieldMapping {
  const mapping: FieldMapping = {
    textPropertyId: null,
    statusPropertyId: null,
    timePropertyId: null,
    boundDataSourceId: dataSourceId
  }

  // Text: 优先 title，否则第一个 rich_text
  const titleProp = properties.find((p) => p.type === 'title')
  if (titleProp) {
    mapping.textPropertyId = titleProp.id
  } else {
    const richTextProp = properties.find((p) => p.type === 'rich_text')
    if (richTextProp) {
      mapping.textPropertyId = richTextProp.id
    }
  }

  // Status: 只允许 status 类型（不允许 select）
  const statusProp = properties.find((p) => p.type === 'status')
  if (statusProp) {
    mapping.statusPropertyId = statusProp.id
  }

  // Time: 优先 date 且 name 包含 start/begin，否则第一个 date
  const dateProps = properties.filter((p) => p.type === 'date')
  const startDateProp = dateProps.find((p) => /start|begin/i.test(p.name))
  if (startDateProp) {
    mapping.timePropertyId = startDateProp.id
  } else if (dateProps.length > 0) {
    mapping.timePropertyId = dateProps[0].id
  }

  return mapping
}

function validateMapping(
  mapping: FieldMapping | null,
  currentDataSourceId: string | null
): { status: MappingStatus; message?: string } {
  if (!mapping) {
    return { status: 'not_configured', message: 'Please configure field mapping first' }
  }
  if (mapping.boundDataSourceId && mapping.boundDataSourceId !== currentDataSourceId) {
    return { status: 'invalid', message: 'Database changed, please re-map fields.' }
  }

  const missing: string[] = []
  if (!mapping.textPropertyId) missing.push('Text')
  if (!mapping.statusPropertyId) missing.push('Status')
  if (!mapping.timePropertyId) missing.push('Time')
  if (missing.length > 0) {
    return {
      status: 'incomplete',
      message: `Please configure these field mappings: ${missing.join(', ')}`
    }
  }

  return { status: 'valid' }
}

// electron-store 是 ESM 模块，需要动态导入
let store: import('electron-store').default<StoreSchema>

function initializeSafeStorageCompatibility(): void {
  if (!safeStorage.isEncryptionAvailable()) return

  try {
    const encryptedToken = store.get('encryptedToken')
    if (encryptedToken) {
      // Reading once initializes safeStorage with the legacy Keychain identity.
      safeStorage.decryptString(Buffer.from(encryptedToken, 'base64'))
    } else {
      // Fresh installations still use the same stable identity. The result is discarded.
      safeStorage.encryptString('')
    }
  } catch {
    // A corrupt token is reported as unconfigured by settings:load.
  }
}

async function initStore(): Promise<void> {
  const Store = (await import('electron-store')).default
  const currentConfigPath = join(app.getPath('userData'), 'config.json')
  const expectedConfigPath = join(app.getPath('appData'), APPLICATION_NAME, 'config.json')

  // Isolated test profiles must never import the user's real legacy configuration.
  if (currentConfigPath === expectedConfigPath) {
    const legacyConfigPaths = ['NotionPin', LEGACY_SAFE_STORAGE_NAME].map((name) =>
      join(app.getPath('appData'), name, 'config.json')
    )
    prepareLocalConfig(legacyConfigPaths, currentConfigPath)
  }

  store = new Store<StoreSchema>({
    configFileMode: 0o600,
    defaults: {
      windowBounds: null,
      isCollapsed: false,
      expandedHeight: DEFAULT_EXPANDED_HEIGHT,
      encryptedToken: null,
      databaseId: null,
      databaseUrl: null,
      dataSourceId: null,
      fieldMapping: null
    }
  })

  // Follow macOS until the user makes an explicit choice in Nopin.
  const darkMode = store.get('darkMode')
  if (typeof darkMode === 'boolean') nativeTheme.themeSource = darkMode ? 'dark' : 'light'
  initializeSafeStorageCompatibility()
  app.setName(APPLICATION_NAME)
}

let mainWindow: BrowserWindow | null = null
let windowState: WindowStateController | null = null

async function openNotionUrl(url: unknown): Promise<boolean> {
  if (!isAllowedNotionUrl(url)) return false

  try {
    await shell.openExternal(url)
    return true
  } catch {
    return false
  }
}

function configureWindowSecurity(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    void openNotionUrl(url)
    return { action: 'deny' }
  })

  // The app has no in-window navigation. Programmatic loadURL/loadFile calls are unaffected.
  window.webContents.on('will-navigate', (event) => event.preventDefault())
}

function getDefaultPosition(): { x: number; y: number } {
  const primaryDisplay = screen.getPrimaryDisplay()
  const { width: screenWidth } = primaryDisplay.workAreaSize
  const { x: workAreaX, y: workAreaY } = primaryDisplay.workArea

  // 默认右上角，留 20px 边距
  return {
    x: workAreaX + screenWidth - WINDOW_WIDTH - 20,
    y: workAreaY + 20
  }
}

// Native window outline, morph and Liquid Glass; null without the macOS addon.
let windowShape: WindowShape | null = null

function createWindow(): void {
  const isCollapsed = store.get('isCollapsed')
  const savedBounds = store.get('windowBounds')
  const defaultPos = getDefaultPosition()

  const expandedHeight = normalizeExpandedHeight(
    isCollapsed ? store.get('expandedHeight') : (savedBounds?.height ?? store.get('expandedHeight'))
  )
  const expandedWidth = normalizeExpandedWidth(
    isCollapsed ? store.get('expandedWidth') : (savedBounds?.width ?? store.get('expandedWidth'))
  )
  const expandedFrame = {
    x: savedBounds?.x ?? defaultPos.x,
    y: savedBounds?.y ?? defaultPos.y,
    width: savedBounds?.width ?? WINDOW_WIDTH,
    height: expandedHeight
  }
  // Older versions saved the collapsed window as a full-width bar; reopen it as the circle
  // that shares that bar's top-right corner.
  const initialFrame =
    isCollapsed && savedBounds && savedBounds.width === COLLAPSED_SIZE
      ? savedBounds
      : isCollapsed
        ? collapsedBounds(expandedFrame)
        : expandedFrame

  // Create the browser window - 默认 400px 宽，可左右拖拽，最小 400px；收起后是 52px 的圆
  // macOS owns the vibrancy surface and window shadow. With the squircle addon the native
  // vibrancy mask defines the outline; without it, Electron's rounded corners remain.
  const windowShapeAddon = loadWindowShape()
  const window = new BrowserWindow({
    ...initialFrame,
    minWidth: isCollapsed ? COLLAPSED_SIZE : WINDOW_MIN_WIDTH,
    minHeight: WINDOW_MIN_HEIGHT,
    show: false,
    frame: false, // 无边框窗口
    transparent: true, // 透明背景
    alwaysOnTop: true, // 置顶
    resizable: !isCollapsed, // 展开时可拖拽调整大小；收起的圆不可调整
    skipTaskbar: false,
    autoHideMenuBar: true,
    // 展开时保留系统阴影；收起的脸不要阴影——macOS 阴影紧贴轮廓有一圈 1px 深色边，
    // 会在玻璃外圈外面再画出一圈"黑色描边"（Liquid Glass 的投影只有 2% 黑，可省略）
    hasShadow: !(isCollapsed && windowShapeAddon),
    backgroundColor: '#00000000', // 完全透明背景
    // macOS 系统级模糊 + 圆角支持
    vibrancy: 'sidebar', // sidebar 提供强模糊且兼容性好
    visualEffectState: 'active',
    // 系统圆角会叠加自己的裁切和描边；使用 squircle 遮罩时关闭
    roundedCorners: !windowShapeAddon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true, // 安全：上下文隔离
      nodeIntegration: false // 安全：禁用 node 集成
    }
  })
  mainWindow = window

  configureWindowSecurity(window)
  windowShape = windowShapeAddon
    ? createWindowShape(window, windowShapeAddon, isCollapsed ? 'circle' : 'squircle')
    : null
  if (isCollapsed) {
    windowShape?.setMaterial(COLLAPSED_MATERIAL)
    windowShape?.setFaceGlass(true)
  }

  window.on('ready-to-show', () => {
    window.show()
  })

  windowState = new WindowStateController(
    window,
    { isCollapsed, expandedHeight, expandedWidth },
    (snapshot) => store.set({ ...store.store, ...snapshot }),
    {
      // The circle needs a smaller minimum size and is not user-resizable. The outline
      // morphs with every native resize step, so the corners round off as the window
      // converges (and square up as it grows back) instead of switching at either end.
      onTransitionStart: (collapsed, from, to) => {
        if (window.isDestroyed()) return
        if (collapsed) {
          windowShape?.dismissPanel()
          windowShape?.setToast(null)
          window.setResizable(false)
          window.setMinimumSize(COLLAPSED_SIZE, WINDOW_MIN_HEIGHT)
        } else if (windowShape) {
          // The expanding window gets its native shadow and material back as it starts growing.
          window.setHasShadow(true)
          windowShape.setMaterial(EXPANDED_MATERIAL)
          windowShape.setFaceGlass(false)
        }
        const expanded = collapsed ? from : to
        windowShape?.morph(Math.min(expanded.width, expanded.height))
      },
      onTransitionEnd: (collapsed) => {
        if (window.isDestroyed()) return
        if (collapsed) {
          windowShape?.set('circle')
          // macOS draws a crisp dark edge with every window shadow; around the glass face it
          // reads as a black outline. The face has no shadow (Liquid Glass's is 2% black).
          if (windowShape) {
            window.setHasShadow(false)
            windowShape.setMaterial(COLLAPSED_MATERIAL)
            windowShape.setFaceGlass(true)
          }
          return
        }
        window.setMinimumSize(WINDOW_MIN_WIDTH, WINDOW_MIN_HEIGHT)
        window.setResizable(true)
        windowShape?.set('squircle')
      },
      animateTo: (bounds) => windowShape?.animate(bounds, WINDOW_FRAME_ANIMATION_MS) ?? false,
      fitToScreen: (bounds) => {
        const { workArea } = screen.getDisplayMatching(bounds)
        return {
          ...bounds,
          x: Math.min(Math.max(bounds.x, workArea.x), workArea.x + workArea.width - bounds.width),
          y: Math.min(Math.max(bounds.y, workArea.y), workArea.y + workArea.height - bounds.height)
        }
      }
    }
  )
  window.on('close', () => windowShape?.dismissPanel())
  const clearWindowGlass = (): void => {
    windowShape?.dismissPanel()
    windowShape?.setToast(null)
    windowShape?.setTabGlass(null)
    windowShape?.setControlGlass([])
  }
  window.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) clearWindowGlass()
  })
  window.webContents.on('render-process-gone', clearWindowGlass)
  window.on('closed', () => {
    windowShape = null
    mainWindow = null
    windowState = null
  })

  // HMR for renderer base on electron-vite cli
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    window.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// IPC Handlers
function setupIPC(): void {
  function secureHandle<TArgs extends unknown[], TResult>(
    channel: string,
    listener: (event: IpcMainInvokeEvent, ...args: TArgs) => TResult
  ): void {
    ipcMain.handle(channel, (event, ...args) => {
      const senderWindow = BrowserWindow.fromWebContents(event.sender)
      const trustedRendererUrl =
        is.dev && process.env['ELECTRON_RENDERER_URL']
          ? process.env['ELECTRON_RENDERER_URL']
          : pathToFileURL(join(__dirname, '../renderer/index.html')).href
      const trustedSender =
        senderWindow === mainWindow &&
        event.senderFrame === event.sender.mainFrame &&
        isTrustedRendererUrl(
          event.senderFrame.url,
          trustedRendererUrl,
          Boolean(is.dev && process.env['ELECTRON_RENDERER_URL'])
        )

      if (!trustedSender) {
        throw new Error(`Blocked IPC sender for ${channel}`)
      }

      return listener(event, ...(args as TArgs))
    })
  }

  secureHandle('window:controlColors', () => {
    if (process.platform !== 'darwin') return null
    const accent = systemPreferences.getAccentColor().replace(/^#/, '')
    return {
      accent: `#${accent}`,
      focus: systemPreferences.getColor('keyboard-focus-indicator')
    }
  })

  secureHandle('window:taskPanel', async (event, input: unknown) => {
    if (!mainWindow || !windowState || windowState.getState().isCollapsed) return 'cancel'
    const request = parseTaskPanel(input, event.sender.getZoomFactor())
    // The renderer fallback also puts the checkmark after the status label.
    // Electron's checkbox menu always puts it before the label.
    return (await windowShape?.showPanel(request)) ?? null
  })

  secureHandle('window:setToast', (event, toast: unknown) => {
    if (!windowShape || !windowState) return false
    if (toast === null) return windowShape.setToast(null)
    if (!isToast(toast) || windowState.getState().isCollapsed) return false
    return windowShape.setToast(toast, event.sender.getZoomFactor())
  })

  secureHandle('window:setControlGlass', (event, rects: unknown) => {
    if (!windowShape?.liquidGlass || !windowState) return false
    if (!Array.isArray(rects) || rects.length > 4) throw new Error('Invalid control count')
    const zoom = event.sender.getZoomFactor()
    return windowShape.setControlGlass(
      windowState.getState().isCollapsed ? [] : rects.map((rect) => glassBounds(rect, zoom))
    )
  })

  secureHandle('window:setTabGlass', (event, rect: unknown, animate: unknown) => {
    // The AppKit tab lens also works with the system material on macOS 13–15.
    if (!windowShape || !windowState) return false
    if (rect === null || windowState.getState().isCollapsed) {
      windowShape.setTabGlass(null)
      return false
    }
    return windowShape.setTabGlass(
      glassBounds(rect, event.sender.getZoomFactor()),
      animate === true
    )
  })

  // 获取窗口状态
  secureHandle('window:getState', () => {
    if (!windowState) throw new Error('Window is closed')
    return {
      ...windowState.getState(),
      liquidGlass: windowShape?.liquidGlass ?? false,
      nativeOrb: windowShape?.nativeOrb ?? false
    }
  })

  // Explicit desired state avoids toggle races and supports reduced motion.
  secureHandle('window:setCollapsed', async (_event, collapsed: unknown, options: unknown) => {
    const request = parseCollapseRequest(collapsed, options)
    if (!windowState) throw new Error('Window is closed')
    const isCollapsed = await windowState.setCollapsed(request.collapsed, request.animate)
    return { isCollapsed, nativeOrb: windowShape?.nativeOrb ?? false }
  })

  secureHandle('window:orbFeedback', (_event, state: unknown) => {
    if (state !== 'idle' && state !== 'hover' && state !== 'pressed') return false
    return windowShape?.orbFeedback(state === 'pressed' ? 2 : state === 'hover' ? 1 : 0) ?? false
  })

  // 拖动收起后的圆（圆本身是按钮，不能用 -webkit-app-region: drag）
  secureHandle('window:moveBy', (_event, dx: unknown, dy: unknown) => {
    if (!mainWindow) return
    const isDelta = (value: unknown): value is number =>
      typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 10000
    if (!isDelta(dx) || !isDelta(dy)) throw new Error('Invalid window offset')
    const [x, y] = mainWindow.getPosition()
    mainWindow.setPosition(Math.round(x + dx), Math.round(y + dy))
  })

  // 关闭窗口
  secureHandle('window:close', () => {
    mainWindow?.close()
  })

  // 最小化窗口
  secureHandle('window:minimize', () => {
    mainWindow?.minimize()
  })

  // 调整窗口大小（供 renderer 拖拽手柄调用）
  secureHandle('window:resize', (_event, width: unknown, height: unknown) => {
    if (!mainWindow) return
    const size = normalizeWindowSize(width, height, WINDOW_MIN_WIDTH, WINDOW_MIN_HEIGHT)
    if (!size) throw new Error('Invalid window size')
    const bounds = mainWindow.getBounds()
    mainWindow.setBounds({ x: bounds.x, y: bounds.y, ...size })
  })

  // ========== Shell IPC ==========

  /**
   * 安全打开外部链接（仅允许 notion.so 域名）
   */
  secureHandle('shell:openExternal', async (_event, url: unknown) => {
    const success = await openNotionUrl(url)
    return success
      ? { success: true }
      : { success: false, error: 'Only secure Notion URLs are allowed' }
  })

  // ========== Settings IPC ==========

  /**
   * 加载设置
   * - 不返回 token 明文，只返回 isTokenConfigured
   */
  secureHandle(
    'settings:load',
    (): {
      isTokenConfigured: boolean
      databaseId: string | null
      databaseUrl: string | null
      dataSourceId: string | null
      fieldMapping: FieldMapping | null
    } => {
      return {
        isTokenConfigured: getDecryptedToken() !== null,
        databaseId: store.get('databaseId'),
        databaseUrl: store.get('databaseUrl'),
        dataSourceId: store.get('dataSourceId'),
        fieldMapping: store.get('fieldMapping')
      }
    }
  )

  /**
   * 清除设置
   */
  const clearSettings = (): { success: boolean } => {
    store.set('encryptedToken', null)
    store.set('databaseId', null)
    store.set('databaseUrl', null)
    store.set('dataSourceId', null)
    store.set('fieldMapping', null)
    return { success: true }
  }
  secureHandle('settings:clear', clearSettings)

  /**
   * 获取解密后的 token（内部辅助函数，不暴露给 renderer）
   */
  function getDecryptedToken(): string | null {
    const encryptedToken = store.get('encryptedToken')
    if (!encryptedToken) return null

    try {
      if (!safeStorage.isEncryptionAvailable()) return null
      const buffer = Buffer.from(encryptedToken, 'base64')
      const token = safeStorage.decryptString(buffer)
      return isValidNotionToken(token) ? token : null
    } catch {
      return null
    }
  }

  // ========== Notion IPC ==========

  /**
   * 测试连接（Save & Verify）
   * 验证 token 和 databaseUrl，获取 dataSourceId 和属性数量
   */
  const verifyConnection = async (
    data: unknown
  ): Promise<{
    success: boolean
    databaseId?: string
    dataSourceId?: string
    propertyCount?: number
    error?: NotionError
  }> => {
    if (!isValidSettingsInput(data)) {
      return {
        success: false,
        error: {
          code: 'invalid_settings',
          message: 'Invalid connection settings',
          userMessage: 'Enter a valid Notion token and database URL'
        }
      }
    }

    // 解析 databaseId
    const databaseId = parseDatabaseId(data.databaseUrl)
    if (!databaseId) {
      return {
        success: false,
        error: {
          code: 'invalid_url',
          message: 'Cannot parse database ID',
          userMessage: 'Cannot parse Database ID, please check URL format'
        }
      }
    }

    try {
      const service = getNotionService(data.token)
      const result = await service.getDatabaseAndDataSources(databaseId)

      if (!result.success) {
        return { success: false, error: result.error }
      }

      if (!result.defaultDataSourceId) {
        return {
          success: false,
          error: {
            code: 'no_data_source',
            message: 'No data source found',
            userMessage: 'No Data Source found in Database, please ensure Database has data'
          }
        }
      }

      // 保存配置
      if (!safeStorage.isEncryptionAvailable()) {
        return {
          success: false,
          error: {
            code: 'secure_storage_unavailable',
            message: 'Secure token storage is unavailable',
            userMessage: 'macOS secure storage is unavailable; the token was not saved'
          }
        }
      }
      const encrypted = safeStorage.encryptString(data.token)
      store.set('encryptedToken', encrypted.toString('base64'))
      store.set('databaseId', databaseId)
      store.set('databaseUrl', data.databaseUrl)
      store.set('dataSourceId', result.defaultDataSourceId)

      // 检查现有映射是否需要失效
      const existingMapping = store.get('fieldMapping')
      if (
        existingMapping?.boundDataSourceId &&
        existingMapping.boundDataSourceId !== result.defaultDataSourceId
      ) {
        // DataSource 变化，清空映射
        store.set('fieldMapping', null)
      }

      return {
        success: true,
        databaseId,
        dataSourceId: result.defaultDataSourceId,
        propertyCount: result.properties?.length || 0
      }
    } catch (error) {
      return {
        success: false,
        error: {
          code: 'unknown',
          message: String(error),
          userMessage: 'Connection test failed: ' + String(error)
        }
      }
    }
  }
  secureHandle('notion:testConnection', (_event, data: unknown) => verifyConnection(data))

  /**
   * 获取 Schema（用于字段映射）
   * 使用 dataSources.retrieve 获取 schema.properties
   */
  const getSchema = async (): Promise<{
    success: boolean
    dataSourceId?: string
    properties?: PropertySchema[]
    error?: NotionError
  }> => {
    const token = getDecryptedToken()
    const databaseId = store.get('databaseId')
    let dataSourceId = store.get('dataSourceId')

    if (!token || !databaseId) {
      return {
        success: false,
        error: {
          code: 'not_configured',
          message: 'Not configured',
          userMessage: 'Please Save & Verify in Connection first'
        }
      }
    }

    try {
      const service = getNotionService(token)

      // 若无 dataSourceId，先通过 databases.retrieve 获取
      if (!dataSourceId) {
        const dbResult = await service.getDatabaseAndDataSources(databaseId)
        if (!dbResult.success || !dbResult.defaultDataSourceId) {
          return {
            success: false,
            error: dbResult.error || {
              code: 'no_data_source',
              message: 'No data source found',
              userMessage: 'Please Save & Verify in Connection first'
            }
          }
        }
        dataSourceId = dbResult.defaultDataSourceId
        store.set('dataSourceId', dataSourceId)
      }

      // 使用 dataSources.retrieve 获取 schema.properties
      const result = await service.getDataSourceSchema(dataSourceId)

      if (result.success && result.properties) {
        return {
          success: true,
          dataSourceId,
          properties: result.properties
        }
      } else {
        return {
          success: false,
          error: result.error || {
            code: 'no_properties',
            message: 'No properties found',
            userMessage: 'Failed to load database schema'
          }
        }
      }
    } catch (error) {
      return {
        success: false,
        error: {
          code: 'unknown',
          message: String(error),
          userMessage: 'Error loading database schema'
        }
      }
    }
  }
  secureHandle('notion:getSchema', getSchema)

  /**
   * 保存字段映射（通过 notionAPI）
   */
  const saveMapping = async (mapping: unknown): Promise<{ success: boolean; error?: string }> => {
    try {
      if (!isValidFieldMapping(mapping)) {
        return { success: false, error: 'Select a Text, Status, and Date field' }
      }
      const token = getDecryptedToken()
      const dataSourceId = store.get('dataSourceId')
      if (!token || !dataSourceId) {
        return { success: false, error: 'Save and verify the connection first' }
      }

      const schemaResult = await getNotionService(token).getDataSourceSchema(dataSourceId)
      if (!schemaResult.success || !schemaResult.properties) {
        return {
          success: false,
          error: schemaResult.error?.userMessage || 'Unable to verify the current database schema'
        }
      }
      if (!isFieldMappingCompatible(mapping, schemaResult.properties)) {
        return {
          success: false,
          error: 'The selected fields no longer match the required Text, Status, and Date types'
        }
      }

      const boundMapping: FieldMapping = {
        ...mapping,
        boundDataSourceId: dataSourceId
      }
      store.set('fieldMapping', boundMapping)
      return { success: true }
    } catch (error) {
      return { success: false, error: String(error) }
    }
  }
  secureHandle('notion:saveFieldMapping', (_event, mapping: unknown) => saveMapping(mapping))

  secureHandle('settings:openNative', () => {
    if (!windowShape || !windowState || windowState.getState().isCollapsed) return 'unavailable'
    return showNativeSettings(
      windowShape,
      {
        configured: getDecryptedToken() !== null,
        url: store.get('databaseUrl') ?? ''
      },
      {
        verify: verifyConnection,
        schema: getSchema,
        selection: (properties) =>
          store.get('fieldMapping') ??
          autoDetectFieldMapping(properties, store.get('dataSourceId')),
        save: saveMapping,
        disconnect: clearSettings,
        setDarkMode: (enabled) => {
          store.set('darkMode', enabled)
          nativeTheme.themeSource = enabled ? 'dark' : 'light'
        }
      }
    )
  })

  /**
   * 查询任务列表
   * 支持 filter、分页、自动发现 dataSourceId
   */
  secureHandle(
    'notion:queryTasks',
    async (
      _event,
      options?: unknown
    ): Promise<{
      success: boolean
      tasks?: NotionTask[]
      hasMore?: boolean
      nextCursor?: string | null
      totalFetched?: number
      error?: NotionError
    }> => {
      if (!isValidQueryTasksInput(options)) {
        return {
          success: false,
          error: {
            code: 'invalid_query',
            message: 'Invalid query options',
            userMessage: 'Unable to query tasks because the filter is invalid'
          }
        }
      }

      const token = getDecryptedToken()
      const databaseId = store.get('databaseId')

      if (!token) {
        return {
          success: false,
          error: {
            code: 'no_token',
            message: 'Token not configured',
            userMessage: 'Please configure Notion Token in settings first'
          }
        }
      }

      if (!databaseId) {
        return {
          success: false,
          error: {
            code: 'no_database',
            message: 'Database not configured',
            userMessage: 'Please configure Database URL in settings first'
          }
        }
      }

      try {
        const service = getNotionService(token)

        // 获取或发现 dataSourceId
        let dataSourceId = store.get('dataSourceId')
        let dbResult: Awaited<ReturnType<typeof service.getDatabaseAndDataSources>> | null = null

        if (!dataSourceId) {
          dbResult = await service.getDatabaseAndDataSources(databaseId)
          if (!dbResult.success) {
            return {
              success: false,
              error: dbResult.error
            }
          }

          if (!dbResult.defaultDataSourceId) {
            return {
              success: false,
              error: {
                code: 'no_data_source',
                message: 'No data source found',
                userMessage: 'No Data Source found in Database, please ensure Database has data'
              }
            }
          }

          dataSourceId = dbResult.defaultDataSourceId
          store.set('dataSourceId', dataSourceId)
        }

        // 获取字段映射
        const fieldMapping = store.get('fieldMapping')

        // 验证映射 - 缺失/无效时不自动检测，返回错误引导用户配置
        const validation = validateMapping(fieldMapping, dataSourceId)
        if (validation.status === 'invalid') {
          store.set('fieldMapping', null)
          return {
            success: false,
            error: {
              code: 'mapping_invalid',
              message: validation.message || 'Mapping invalid',
              userMessage: 'Database changed, please reconfigure field mapping'
            }
          }
        }
        if (validation.status === 'not_configured' || validation.status === 'incomplete') {
          return {
            success: false,
            error: {
              code: 'mapping_not_configured',
              message: validation.message || 'Mapping not configured',
              userMessage:
                'Please configure Text / Status / Time mapping in Settings → Field Mapping'
            }
          }
        }

        // 查询所有任务（自动分页，使用 filter_properties）
        const result = await service.queryAllTasks({
          dataSourceId,
          statusFilter: options?.statusFilter,
          fieldMapping
        })

        return result
      } catch (error) {
        return {
          success: false,
          error: {
            code: 'unknown',
            message: String(error),
            userMessage: 'Error querying tasks: ' + String(error)
          }
        }
      }
    }
  )

  /**
   * 更新任务（Title/Status/Due）
   * 支持节流合并和 429 重试
   */
  secureHandle('notion:updateTask', async (_event, options: unknown): Promise<UpdateTaskResult> => {
    if (!isValidUpdateTaskInput(options)) {
      return {
        success: false,
        error: {
          code: 'invalid_update',
          message: 'Invalid task update',
          userMessage: 'Unable to update this task because the change is invalid'
        }
      }
    }

    const token = getDecryptedToken()
    let fieldMapping = store.get('fieldMapping')

    if (!token) {
      return {
        success: false,
        error: {
          code: 'no_token',
          message: 'Token not configured',
          userMessage: 'Please configure Notion Token in settings first'
        }
      }
    }

    const databaseId = store.get('databaseId')
    if (!databaseId) {
      return {
        success: false,
        error: {
          code: 'no_database',
          message: 'Database not configured',
          userMessage: 'Please configure Database URL in settings first'
        }
      }
    }

    // 若未配置字段映射，尝试自动检测并保存
    if (!fieldMapping) {
      try {
        const service = getNotionService(token)
        const dbResult = await service.getDatabaseAndDataSources(databaseId)
        if (dbResult.success && dbResult.properties?.length) {
          const dataSourceId = store.get('dataSourceId')
          fieldMapping = autoDetectFieldMapping(dbResult.properties, dataSourceId)
          store.set('fieldMapping', fieldMapping)
        }
      } catch {
        // 忽略自动检测失败
      }
    }

    if (!fieldMapping) {
      return {
        success: false,
        error: {
          code: 'no_field_mapping',
          message: 'Field mapping not configured',
          userMessage: 'Please configure field mapping in Settings → Field Mapping'
        }
      }
    }

    try {
      const service = getNotionService(token)

      // 获取属性类型映射（用于判断 status 是 status 还是 select）
      const propertyTypes: Record<string, string> = {}
      const dataSourceId = store.get('dataSourceId')
      if (dataSourceId) {
        const schemaResult = await service.getDataSourceSchema(dataSourceId)
        if (schemaResult.success && schemaResult.properties) {
          for (const prop of schemaResult.properties) {
            propertyTypes[prop.id] = prop.type
          }
        }
      }

      const result = await service.updateTask({
        pageId: options.pageId,
        updates: options.updates,
        fieldMapping,
        propertyTypes
      })

      return result
    } catch (error) {
      return {
        success: false,
        error: {
          code: 'unknown',
          message: String(error),
          userMessage: 'Error updating task: ' + String(error)
        }
      }
    }
  })

  /**
   * 清除 Notion service 缓存（设置更改时调用）
   */
  secureHandle('notion:clearCache', () => {
    clearNotionServiceCache()
    return { success: true }
  })
}

// This method will be called when Electron has finished initialization
app.whenReady().then(async () => {
  // 初始化 store
  await initStore()

  // Default open or close DevTools by F12 in development
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // 设置 IPC
  setupIPC()

  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})
