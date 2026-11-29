import { useState, useCallback, useRef, useEffect, useMemo, useDeferredValue, memo } from 'react'
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { AnimatedTabs, type AnimatedTabIcon } from '@/components/ui/tabs'
import { HomeIcon } from '@/components/ui/home-icon'
import { CircleDashedIcon } from '@/components/ui/circle-dashed-icon'
import { AlarmClockIcon } from '@/components/ui/alarm-clock-icon'
import { AlarmClockCheckIcon } from '@/components/ui/alarm-clock-check-icon'
import { TaskStatusSelect, type StatusOptionWithColor } from '@/components/TaskStatusSelect'
import {
  ExternalLink,
  Check,
  X,
  LoaderCircle,
  Inbox,
  CircleAlert,
  CircleCheck,
  CircleX,
  Settings2
} from 'lucide-react'
import type {
  NotionTask,
  NotionError,
  StatusFilterKey,
  PropertyUpdate,
  FieldMapping,
  StatusOption
} from '../../../preload'
import { parseNotionDate, toNotionDate } from '../../../shared/date'
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Calendar } from '@/components/ui/calendar'
import { statusMatchesFilter } from '../../../shared/statusFilters'

// ========== 常量配置 ==========

const POLL_INTERVAL = 3 * 60 * 1000 // 3 分钟轮询

// 所有页签共用的任务缓存（主进程返回同一页任务，页签只是本地过滤）
const TASKS_QUERY_KEY = ['notion', 'tasks', 'all'] as const

// Tab 配置 - 名称与 Notion 对应
const TABS: { key: StatusFilterKey; label: string; icon?: AnimatedTabIcon }[] = [
  { key: 'all', label: 'All', icon: HomeIcon },
  { key: 'todo', label: 'Not started', icon: CircleDashedIcon },
  { key: 'in-progress', label: 'In progress', icon: AlarmClockIcon },
  { key: 'done', label: 'Done', icon: AlarmClockCheckIcon }
]

// Notion API 颜色名 → hex（与 Notion UI 一致）
const NOTION_COLOR_MAP: Record<string, { bg: string; text: string }> = {
  default: { bg: '#37352f20', text: '#37352f' },
  gray: { bg: '#9b9a9720', text: '#9b9a97' },
  brown: { bg: '#64473a20', text: '#64473a' },
  orange: { bg: '#d9730d20', text: '#d9730d' },
  yellow: { bg: '#dfab0120', text: '#dfab01' },
  green: { bg: '#0f7b6c20', text: '#0f7b6c' },
  blue: { bg: '#0b6e9920', text: '#0b6e99' },
  purple: { bg: '#6940a520', text: '#6940a5' },
  pink: { bg: '#ad1a7220', text: '#ad1a72' },
  red: { bg: '#e03e3e20', text: '#e03e3e' }
}

// 默认状态选项（无 API 数据时回退）
const DEFAULT_STATUS_OPTIONS = [
  { value: 'Not started', label: 'Not started', bg: '#e03e3e20', text: '#e03e3e' },
  { value: 'In progress', label: 'In progress', bg: '#d9730d20', text: '#d9730d' },
  { value: 'Done', label: 'Done', bg: '#0f7b6c20', text: '#0f7b6c' }
]

// ========== 任务项组件 ==========

interface TaskItemProps {
  task: NotionTask
  statusOptions: StatusOptionWithColor[]
  onUpdate: (pageId: string, updates: PropertyUpdate[]) => void
  isUpdating: boolean
  updateError: NotionError | null
}

// memo：切换页签、轮询状态变化时，未变的任务行不再重新渲染
const TaskItem = memo(function TaskItem({
  task,
  statusOptions,
  onUpdate,
  isUpdating,
  updateError
}: TaskItemProps): React.JSX.Element {
  // 编辑状态
  const [isEditingTitle, setIsEditingTitle] = useState(false)
  const [editTitle, setEditTitle] = useState(task.title)
  const titleInputRef = useRef<HTMLInputElement>(null)

  // Title 编辑开始时聚焦
  useEffect(() => {
    if (isEditingTitle && titleInputRef.current) {
      titleInputRef.current.focus()
      titleInputRef.current.select()
    }
  }, [isEditingTitle])

  const handleOpenInNotion = (): void => {
    // 使用安全的 preload API 打开外部链接（仅允许 notion.so 域名）
    window.windowAPI.openExternal(task.url)
  }

  // ========== Title 编辑 ==========
  const handleTitleClick = (): void => {
    setEditTitle(task.title)
    setIsEditingTitle(true)
  }

  const handleTitleSave = (): void => {
    const trimmed = editTitle.trim()
    if (trimmed && trimmed !== task.title) {
      onUpdate(task.id, [{ field: 'title', value: trimmed }])
    }
    setIsEditingTitle(false)
  }

  const handleTitleCancel = (): void => {
    setEditTitle(task.title)
    setIsEditingTitle(false)
  }

  const handleTitleKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      handleTitleSave()
    } else if (e.key === 'Escape') {
      handleTitleCancel()
    }
  }

  // ========== Status 编辑 ==========
  const handleStatusChange = (newStatus: string): void => {
    if (newStatus !== task.status) {
      onUpdate(task.id, [{ field: 'status', value: newStatus }])
    }
  }

  // ========== Due 编辑（shadcn Date Picker：Popover + Calendar）==========
  const [isDueOpen, setIsDueOpen] = useState(false)
  // Clicks Radix never sees must still close the picker: the header is a native drag region
  // (macOS takes those clicks to move the window), and clicks outside the window only blur it.
  useEffect(() => {
    if (!isDueOpen) return
    const root = document.documentElement
    root.dataset.popoverOpen = 'true'
    const close = (): void => setIsDueOpen(false)
    window.addEventListener('blur', close)
    return () => {
      delete root.dataset.popoverOpen
      window.removeEventListener('blur', close)
    }
  }, [isDueOpen])
  const dueTriggerRef = useRef<HTMLButtonElement>(null)
  const [dueZoom, setDueZoom] = useState<number>(DUE_PICKER_ZOOM.max)
  const [dueTopAnchor, setDueTopAnchor] = useState<DueAnchor | null>(null)
  // Show the whole picker at 80%: beside the date when one side has room, otherwise pinned to
  // the top of the window (over the header). Only a window too short even for that scales it
  // down, to 60% at most, so the header and Clear row are never cut off.
  const handleDueOpenChange = (open: boolean): void => {
    const trigger = dueTriggerRef.current
    if (open && trigger) {
      const box = trigger.getBoundingClientRect()
      const height = task.due ? DUE_PICKER_HEIGHT.withClear : DUE_PICKER_HEIGHT.plain
      const beside = Math.max(box.top, window.innerHeight - box.bottom) - DUE_PICKER_GAP
      const fitsBeside = beside >= height * DUE_PICKER_ZOOM.max
      const room = fitsBeside ? beside : window.innerHeight - 2 * DUE_PICKER_GAP
      setDueTopAnchor(fitsBeside ? null : topAnchor(box.left))
      setDueZoom(Math.min(DUE_PICKER_ZOOM.max, Math.max(DUE_PICKER_ZOOM.min, room / height)))
    }
    setIsDueOpen(open)
  }
  const selectedDue = task.due ? parseNotionDate(task.due) : null
  const setDue = (newDue: string | null): void => {
    if (newDue !== task.due) {
      onUpdate(task.id, [{ field: 'due', value: newDue }])
    }
    setIsDueOpen(false)
  }

  // 日期格式化 - 设计稿 daIAG: Today / Jan 27
  const formatDue = (due: string | null): string => {
    if (!due) return ''
    const date = parseNotionDate(due)
    if (!date) return ''

    const today = new Date()
    const tomorrow = new Date(today)
    tomorrow.setDate(tomorrow.getDate() + 1)
    if (date.toDateString() === today.toDateString()) return 'Today'
    if (date.toDateString() === tomorrow.toDateString()) return 'Tomorrow'
    const months = [
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
      'Jul',
      'Aug',
      'Sep',
      'Oct',
      'Nov',
      'Dec'
    ]
    return `${months[date.getMonth()]} ${date.getDate()}`
  }

  // 状态颜色 - 从 statusOptions 查找，否则用默认
  const getStatusStyle = (status: string | null): { bg: string; text: string } => {
    if (!status) return statusOptions[0] ?? DEFAULT_STATUS_OPTIONS[0]
    const opt = statusOptions.find((o) => o.value === status)
    return opt ?? statusOptions[0] ?? DEFAULT_STATUS_OPTIONS[0]
  }

  // Due 日期颜色
  const getDueColor = (due: string | null): string => {
    if (!due) return 'text-muted-foreground'
    const date = parseNotionDate(due)
    if (!date) return 'text-muted-foreground'
    const today = new Date()
    today.setHours(0, 0, 0, 0)

    if (date < today) {
      return 'text-muted-foreground' // 已过期，不用 red
    }
    if (date.toDateString() === today.toDateString()) {
      return 'text-amber-500' // 今天
    }
    return 'text-muted-foreground'
  }

  const statusStyle = getStatusStyle(task.status)

  return (
    <div
      className={`task-row group relative rounded-lg transition-colors ${isUpdating ? 'opacity-70' : ''}`}
    >
      {/* List inset 8px + row inset 8px aligns content with the 16px header/tabs. */}
      <div className="flex flex-col p-2 rounded-lg hover:bg-muted/30">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2 min-w-0 min-h-6">
            {isEditingTitle ? (
              <div className="flex-1 flex items-center gap-1 min-w-0">
                <input
                  ref={titleInputRef}
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  onKeyDown={handleTitleKeyDown}
                  onBlur={handleTitleSave}
                  className="flex-1 px-1.5 py-0.5 text-sm border border-ring rounded bg-background focus:outline-none focus:ring-1 focus:ring-ring min-w-0"
                />
                <button
                  onClick={handleTitleSave}
                  aria-label="Save title"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-muted"
                >
                  <Check className="h-3 w-3 text-green-600" />
                </button>
                <button
                  onClick={handleTitleCancel}
                  aria-label="Cancel title edit"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-muted"
                >
                  <X className="h-3 w-3 text-muted-foreground" />
                </button>
              </div>
            ) : (
              <div className="flex-1 flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  className="task-title flex-1 text-start text-sm font-medium leading-5 truncate min-w-0 cursor-pointer hover:text-foreground/80"
                  title={`Click to edit: ${task.title}`}
                  onClick={handleTitleClick}
                >
                  {task.title}
                </button>
              </div>
            )}
            <button
              onClick={handleOpenInNotion}
              className="flex h-6 w-6 items-center justify-center shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 rounded hover:bg-muted transition-opacity duration-150"
              title="Open in Notion"
              aria-label={`Open in Notion: ${task.title}`}
            >
              <ExternalLink className="h-3 w-3 text-muted-foreground" />
            </button>
          </div>

          {/* Status and date share a 24px line box and an 8px gap. */}
          <div className="task-meta flex flex-wrap items-center gap-x-2 gap-y-1">
            <TaskStatusSelect
              value={task.status}
              options={statusOptions}
              style={statusStyle}
              onChange={handleStatusChange}
            />
            {/* .task-due: 12px, 设计稿 muted-foreground */}
            <Popover open={isDueOpen} onOpenChange={handleDueOpenChange}>
              {dueTopAnchor && <PopoverAnchor virtualRef={dueTopAnchor} />}
              <PopoverTrigger asChild>
                <button
                  ref={dueTriggerRef}
                  type="button"
                  className={`task-due flex min-w-6 min-h-6 shrink-0 items-center text-xs ${getDueColor(task.due)} cursor-pointer hover:opacity-80 transition-opacity`}
                  title="Click to set due date"
                  aria-label={task.due ? `Due ${formatDue(task.due)}, change date` : 'Set due date'}
                >
                  {task.due ? (
                    formatDue(task.due)
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </button>
              </PopoverTrigger>
              {/* Size limits live in .due-picker (they must account for its zoom). */}
              <PopoverContent
                className="due-picker glass-panel w-auto p-0"
                style={{ '--due-picker-zoom': dueZoom } as React.CSSProperties}
                align="start"
                collisionPadding={8}
              >
                <Calendar
                  className="ios-calendar"
                  showOutsideDays={false}
                  formatters={{ formatWeekdayName: formatIosWeekday }}
                  mode="single"
                  required
                  selected={selectedDue ?? undefined}
                  defaultMonth={selectedDue ?? undefined}
                  onSelect={(date) => setDue(toNotionDate(date))}
                  autoFocus
                />
                {task.due && (
                  <div className="ios-calendar-footer">
                    <button type="button" onClick={() => setDue(null)}>
                      Clear Date
                    </button>
                  </div>
                )}
              </PopoverContent>
            </Popover>
          </div>
        </div>
      </div>

      {updateError && (
        <div className="mb-2 p-2 bg-destructive/10 text-destructive text-xs rounded wrap-anywhere">
          {updateError.userMessage}
        </div>
      )}
    </div>
  )
})

// The iOS picker at full (kit) size: 377pt tall with its bottom row, 324pt without it.
const DUE_PICKER_HEIGHT = { withClear: 377, plain: 324 } as const
// Shown at 80% of the kit size, shrinking to 60% where the window has less room.
const DUE_PICKER_ZOOM = { max: 0.8, min: 0.6 } as const
// Popover offset from the date plus Radix collision padding.
const DUE_PICKER_GAP = 4 + 8

type DueAnchor = React.RefObject<{ getBoundingClientRect: () => DOMRect }>

// A point at the top of the window, above the date: the picker opens downward from it.
const topAnchor = (left: number): DueAnchor => ({
  current: { getBoundingClientRect: () => new DOMRect(left, DUE_PICKER_GAP - 4, 0, 0) }
})

// iOS pickers label weekdays with three uppercase letters (SUN, MON…).
const formatIosWeekday = (date: Date): string =>
  date.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase()

// ========== 错误显示组件 - 设计稿 b9usq ==========

interface ErrorDisplayProps {
  error: NotionError
  onRetry: () => void
  onOpenSettings?: () => void
}

function ErrorDisplay({ error, onRetry, onOpenSettings }: ErrorDisplayProps): React.JSX.Element {
  const isPermissionError =
    error.code === 'not_found' || error.code === 'restricted' || error.code === 'unauthorized'
  const isMappingError = error.code === 'mapping_not_configured' || error.code === 'mapping_invalid'

  return (
    <div className="state-screen">
      <CircleAlert className="h-8 w-8 shrink-0" style={{ color: '#FF3B30' }} />
      <div className="w-full space-y-2">
        <p className="text-xs font-medium text-center" style={{ color: '#FF3B30' }}>
          {isMappingError ? 'Please configure field mapping' : 'Failed to load tasks'}
        </p>
        <p className="text-xs text-muted-foreground text-center whitespace-pre-wrap">
          {error.userMessage}
        </p>
        {isPermissionError && (
          <p className="text-xs text-amber-600 text-center">
            💡 Notion → ••• → Add connections → 选择 Integration
          </p>
        )}
        {error.code === 'rate_limited' && error.retryAfter && (
          <p className="text-xs text-amber-600">⏱ Retry after {error.retryAfter}s</p>
        )}
      </div>
      {isMappingError && onOpenSettings && (
        <Button
          variant="outline"
          size="sm"
          className="min-h-9 max-w-full px-[18px] text-[13px] font-medium bg-white/25 border-white/50"
          onClick={onOpenSettings}
        >
          Go to Field Mapping
        </Button>
      )}
      {!isMappingError && (
        <Button
          variant="outline"
          size="sm"
          className="min-h-9 max-w-full px-[18px] text-[13px] font-medium bg-white/25 border-white/50"
          onClick={onRetry}
        >
          Retry
        </Button>
      )}
    </div>
  )
}

// ========== 空状态组件 - 设计稿 jEr6v ==========

interface EmptyStateProps {
  statusFilter: StatusFilterKey
}

function EmptyState({ statusFilter }: EmptyStateProps): React.JSX.Element {
  const messages: Record<StatusFilterKey, string> = {
    all: 'No tasks',
    todo: 'No Not started tasks',
    'in-progress': 'No In progress tasks',
    done: 'No Done tasks'
  }

  return (
    <div className="state-screen">
      <Inbox className="h-8 w-8 shrink-0 text-muted-foreground opacity-50" />
      <span className="text-[13px] font-medium text-muted-foreground">
        {messages[statusFilter]}
      </span>
    </div>
  )
}

// ========== 加载状态组件 - 设计稿 JdjqO ==========

function LoadingState(): React.JSX.Element {
  return (
    <div className="state-screen">
      <LoaderCircle className="h-6 w-6 animate-spin shrink-0" style={{ color: '#007AFF' }} />
      <span className="text-[13px] font-medium" style={{ color: '#737373' }}>
        Loading...
      </span>
    </div>
  )
}

// ========== Tab 组件 ==========

interface TaskTabsProps {
  activeTab: StatusFilterKey
  onTabChange: (tab: StatusFilterKey) => void
}

function TaskTabs({ activeTab, onTabChange }: TaskTabsProps): React.JSX.Element {
  const tabItems = TABS.map((t) => ({ title: t.label, value: t.key, icon: t.icon }))

  return (
    <div className="task-filters shrink-0 relative z-10">
      <div className="task-tabs px-4 py-2">
        <AnimatedTabs
          tabs={tabItems}
          activeValue={activeTab}
          onTabChange={(v) => onTabChange(v as StatusFilterKey)}
        />
      </div>
    </div>
  )
}

// ========== Sonner Toast - 设计稿 ztHkN (Success) / g85va (Error) 100% 复刻
// padding 12 16, gap 12, cornerRadius 8, bg #fff, border #e5e5e5
// shadow: blur 12, color #0000000d, offset y:4, spread -1
// icon: circle-check 18x18 #16a34a | circle-x 18x18 #d44c47
// text: Inter 12px normal #737373

interface SonnerToastProps {
  type: 'success' | 'error'
  onDismiss: () => void
}

function SonnerToast({ type, onDismiss }: SonnerToastProps): React.JSX.Element {
  useEffect(() => {
    const timer = setTimeout(onDismiss, 3000)
    return () => clearTimeout(timer)
  }, [onDismiss])

  const isSuccess = type === 'success'
  return (
    <div
      className="app-toast fixed bottom-14 inset-x-4 mx-auto w-fit max-w-[calc(100vw_-_32px)] z-40 flex items-start animate-in slide-in-from-bottom-2"
      style={{
        padding: '12px 16px',
        gap: 12,
        background: '#ffffff',
        border: '1px solid #e5e5e5',
        borderRadius: 8,
        boxShadow: '0 4px 12px -1px rgba(0,0,0,0.05)'
      }}
    >
      {isSuccess ? (
        <CircleCheck className="h-[18px] w-[18px] shrink-0" style={{ color: '#16a34a' }} />
      ) : (
        <CircleX className="h-[18px] w-[18px] shrink-0" style={{ color: '#d44c47' }} />
      )}
      <span className="min-w-0" style={{ fontSize: 12, color: '#737373' }}>
        {isSuccess ? 'Changes saved successfully' : 'Failed to update task'}
      </span>
    </div>
  )
}

// 将 Notion API 的 StatusOption[] 转为带 hex 颜色的选项
function toStatusOptionsWithColor(opts: StatusOption[] | undefined): StatusOptionWithColor[] {
  if (!opts?.length) return DEFAULT_STATUS_OPTIONS
  return opts.map((o) => {
    const colors = NOTION_COLOR_MAP[o.color] ?? NOTION_COLOR_MAP.default
    return {
      value: o.name,
      label: o.name,
      bg: colors.bg,
      text: colors.text
    }
  })
}

// ========== 主组件 ==========

interface TaskListProps {
  isConfigured: boolean
  fieldMapping?: FieldMapping | null
  onOpenSettings?: () => void
  onQueryReady?: (controls: { refetch: () => Promise<unknown>; isFetching: boolean } | null) => void
}

// Window-only state changes must not re-render hundreds of unchanged task rows.
export const TaskList = memo(function TaskList({
  isConfigured,
  fieldMapping,
  onOpenSettings,
  onQueryReady
}: TaskListProps): React.JSX.Element {
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState<StatusFilterKey>('all')
  const [updateError, setUpdateError] = useState<NotionError | null>(null)
  const [updateSuccess, setUpdateSuccess] = useState(false)
  const [updatingTaskIds, setUpdatingTaskIds] = useState<Set<string>>(new Set())

  // 获取 Database Schema（含 status 选项和颜色）
  const { data: schemaData } = useQuery({
    queryKey: ['notion', 'schema'],
    queryFn: async () => {
      const result = await window.notionAPI.getSchema()
      if (!result.success) return null
      return result.properties ?? []
    },
    enabled: isConfigured,
    staleTime: 5 * 60 * 1000, // 5 分钟
    retry: false
  })

  // 从 schema 中提取 status 选项（仅 status 类型，不含 select）- 使用 useMemo 缓存
  const statusOptions = useMemo<StatusOptionWithColor[]>(() => {
    const schemaProperties = schemaData ?? []
    const statusPropId = fieldMapping?.statusPropertyId
    const prop = statusPropId
      ? schemaProperties.find(
          (property) => property.id === statusPropId && property.type === 'status'
        )
      : schemaProperties.find((property) => property.type === 'status')
    return toStatusOptionsWithColor(prop?.options)
  }, [schemaData, fieldMapping?.statusPropertyId])

  // TanStack Query 查询任务：主进程每次都取同一页任务再按状态过滤，
  // 所以只取一次 all，页签在本地过滤——切换页签不再发网络请求、不再闪 Loading
  const { data, isLoading, isFetching, isError, error, refetch, dataUpdatedAt } = useQuery({
    queryKey: TASKS_QUERY_KEY,
    queryFn: async () => {
      const result = await window.notionAPI.queryTasks({
        statusFilter: 'all'
      })
      if (!result.success) {
        throw result.error
      }
      return {
        tasks: result.tasks || [],
        hasMore: result.hasMore,
        totalFetched: result.totalFetched
      }
    },
    enabled: isConfigured,
    refetchInterval: POLL_INTERVAL,
    refetchOnWindowFocus: false, // 不在 focus 时抢焦点
    staleTime: 30 * 1000,
    retry: false
  })

  // 页签高亮立即响应；列表过滤用延迟值在后台渲染，不和切换动画抢主线程
  const listTab = useDeferredValue(activeTab)
  const tasks = useMemo(
    () => (data?.tasks ?? []).filter((task) => statusMatchesFilter(task.status, listTab)),
    [data?.tasks, listTab]
  )

  // 向 App 暴露 refetch 和 isFetching（用于刷新按钮和 Toast）
  useEffect(() => {
    if (!onQueryReady) return
    if (isConfigured) {
      onQueryReady({
        refetch: () => refetch({ throwOnError: true }),
        isFetching
      })
    } else {
      onQueryReady(null)
    }
  }, [onQueryReady, isConfigured, refetch, isFetching])

  // 缓存数据类型
  type TasksCacheData = { tasks: NotionTask[]; hasMore?: boolean; totalFetched?: number }

  // 更新任务 Mutation（乐观更新）
  // 所有页签共用一份缓存：改状态后任务会自动移入/移出当前页签的过滤结果
  const updateMutation = useMutation({
    mutationFn: async ({ pageId, updates }: { pageId: string; updates: PropertyUpdate[] }) => {
      const result = await window.notionAPI.updateTask({ pageId, updates })
      if (!result.success) {
        throw result.error
      }
      return result
    },
    // 乐观更新
    onMutate: async ({ pageId, updates }) => {
      // 取消所有 tasks 相关的查询，避免覆盖乐观更新
      await queryClient.cancelQueries({ queryKey: ['notion', 'tasks'] })

      // 记录正在更新的任务
      setUpdatingTaskIds((prev) => new Set(prev).add(pageId))

      // 保存快照用于回滚
      const previousTasks = queryClient.getQueryData<TasksCacheData>(TASKS_QUERY_KEY)

      // 辅助函数：更新单个任务
      const updateTaskInList = (task: NotionTask): NotionTask => {
        if (task.id !== pageId) return task
        const updated = { ...task }
        for (const u of updates) {
          if (u.field === 'title' && u.value !== null) {
            updated.title = u.value
          } else if (u.field === 'status') {
            updated.status = u.value
          } else if (u.field === 'due') {
            updated.due = u.value
          }
        }
        return updated
      }

      queryClient.setQueryData<TasksCacheData>(TASKS_QUERY_KEY, (old) =>
        old ? { ...old, tasks: old.tasks.map(updateTaskInList) } : old
      )

      return { previousTasks }
    },
    // 错误回滚
    onError: (err, { pageId }, context) => {
      if (context?.previousTasks) {
        queryClient.setQueryData(TASKS_QUERY_KEY, context.previousTasks)
      }
      // 显示错误
      setUpdateError(err as unknown as NotionError)
      // 移除更新状态
      setUpdatingTaskIds((prev) => {
        const next = new Set(prev)
        next.delete(pageId)
        return next
      })
    },
    // 成功后 - 设计稿 qu2Ld: "Changes saved successfully"
    onSuccess: (_, { pageId }) => {
      setUpdatingTaskIds((prev) => {
        const next = new Set(prev)
        next.delete(pageId)
        return next
      })
      setUpdateSuccess(true)
      // 延迟 5 秒后静默同步，确保最终一致性（避免乐观更新与服务端不一致）
      setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ['notion', 'tasks'] })
      }, 5000)
    }
  })

  // 处理任务更新
  // mutate 引用稳定（整个 mutation 对象每次渲染都会变），保证 TaskItem 的 memo 生效
  const { mutate: mutateTask } = updateMutation
  const handleTaskUpdate = useCallback(
    (pageId: string, updates: PropertyUpdate[]) => {
      mutateTask({ pageId, updates })
    },
    [mutateTask]
  )

  // 手动刷新
  const handleRefresh = (): void => {
    queryClient.invalidateQueries({ queryKey: ['notion', 'tasks'] })
    // React Query 会自动 refetch stale 的活跃查询，无需显式调用 refetch()
  }

  // 格式化最后同步时间
  const formatLastSynced = (): string => {
    if (!dataUpdatedAt) return ''
    const date = new Date(dataUpdatedAt)
    const hours = date.getHours().toString().padStart(2, '0')
    const minutes = date.getMinutes().toString().padStart(2, '0')
    return `${hours}:${minutes}`
  }

  // 清除更新 Toast（成功/失败）
  const handleDismissToast = useCallback(() => {
    setUpdateError(null)
    setUpdateSuccess(false)
  }, [])

  // 未配置状态
  if (!isConfigured) {
    return (
      <div className="p-4 text-center">
        <p className="text-sm text-muted-foreground">Please configure Notion connection first</p>
      </div>
    )
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      <TaskTabs activeTab={activeTab} onTabChange={setActiveTab} />

      <div className="task-scroll flex-1 min-h-0 overflow-auto px-2 pb-2 relative">
        {/* 刷新时也展示 loading 态 - 设计稿 JdjqO */}
        {isLoading || isFetching ? (
          <LoadingState />
        ) : isError && error ? (
          <ErrorDisplay
            error={error as unknown as NotionError}
            onRetry={handleRefresh}
            onOpenSettings={onOpenSettings}
          />
        ) : tasks.length === 0 ? (
          <EmptyState statusFilter={listTab} />
        ) : (
          <div className="flex flex-col gap-2">
            {tasks.map((task) => (
              <TaskItem
                key={task.id}
                task={task}
                statusOptions={statusOptions}
                onUpdate={handleTaskUpdate}
                isUpdating={updatingTaskIds.has(task.id)}
                updateError={null}
              />
            ))}
          </div>
        )}
      </div>

      <footer
        className="flex min-h-10 items-center justify-end px-4 py-2 shrink-0 relative"
        style={{
          boxShadow: '0 -3px 7px rgba(0, 0, 0, 0.06)',
          backgroundColor: 'rgba(255, 255, 255, 0.5)',
          backdropFilter: 'blur(8px)',
          WebkitBackdropFilter: 'blur(8px)'
        }}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            className="min-w-0 wrap-anywhere text-xs"
            style={{
              fontSize: 12,
              fontWeight: 400,
              color: '#737373',
              opacity: 0.7
            }}
          >
            Last sync: {formatLastSynced() || '--:--'}
          </span>
          {onOpenSettings && (
            <button
              onClick={onOpenSettings}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded transition-opacity duration-150 hover:opacity-80"
              title="Settings"
              aria-label="Open settings"
            >
              <Settings2 className="size-(--icon-size) text-icon" />
            </button>
          )}
        </div>
      </footer>

      {updateSuccess && <SonnerToast type="success" onDismiss={handleDismissToast} />}
      {updateError && <SonnerToast type="error" onDismiss={handleDismissToast} />}
    </div>
  )
})
