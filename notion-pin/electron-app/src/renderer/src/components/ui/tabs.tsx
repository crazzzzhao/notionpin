'use client'

import { LayoutGroup, MotionConfig, motion, type Transition } from 'motion/react'
import { useId } from 'react'
import { SFSymbol } from './sf-symbol'
import { useTabGlass } from './useTabGlass'
import { cn } from '@/lib/utils'

// ========== Tab 条（受控） ==========

export type AnimatedTabIcon =
  | 'square.grid.2x2'
  | 'circle.dashed'
  | 'alarm'
  | 'clock.badge.checkmark'

// The system supplies a single image. Animate its wrapper independently of
// both the symbol mask and the tab's layout transform.
function playIcon(button: HTMLButtonElement, icon: AnimatedTabIcon): void {
  const layer = button.querySelector('[data-tab-icon]')
  if (!layer || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  for (const animation of layer.getAnimations()) animation.cancel()
  if (icon === 'square.grid.2x2') {
    layer.animate(
      { clipPath: ['inset(0 0 48% 0)', 'inset(0 0 0% 0)'], opacity: [0.55, 1] },
      { duration: 600, easing: 'ease-out' }
    )
  } else if (icon === 'circle.dashed') {
    // Reveal the dashes clockwise. Keep a faint outline visible throughout.
    layer.animate(
      Array.from({ length: 33 }, (_, i) => ({
        maskImage: `conic-gradient(black ${i / 32}turn, rgb(0 0 0 / 15%) 0)`
      })),
      1000
    )
  } else {
    layer.animate(
      {
        transform: [
          'none',
          ...[-1, 1, -1, 1, -1, 0].map((x) => `translate(${x}px, -1.5px)`),
          'none'
        ]
      },
      { duration: 420 }
    )
  }
}

export interface AnimatedTabItem {
  title: string
  value: string
  // 可选的动画图标：点击页签时播放一次
  icon?: AnimatedTabIcon
}

interface AnimatedTabsProps {
  tabs: AnimatedTabItem[]
  activeValue: string
  onTabChange: (value: string) => void
  nativeLens?: boolean
  containerClassName?: string
  activeTabClassName?: string
  tabClassName?: string
}

// 页签一天切换几十次：动作要快、无回弹，300ms 内落位
const TAB_SPRING: Transition = { type: 'spring', bounce: 0, duration: 0.3 }
// 文字入场：opacity + 轻微 blur 掩盖与宽度变化的交叠；强 ease-out
const LABEL_ENTER: Transition = { duration: 0.18, delay: 0.08, ease: [0.23, 1, 0.32, 1] }
// 按下反馈
const PRESS: Transition = { duration: 0.16, ease: [0.23, 1, 0.32, 1] }

export function AnimatedTabs({
  tabs,
  activeValue,
  onTabChange,
  nativeLens = false,
  containerClassName,
  activeTabClassName,
  tabClassName
}: AnimatedTabsProps): React.JSX.Element {
  // 每个页签都有图标时进入紧凑模式：未选中只显示图标，选中才展开文字
  const compact = tabs.length > 0 && tabs.every((tab) => tab.icon)
  const rail = useTabGlass(nativeLens, activeValue)
  const highlightId = `tab-highlight-${useId()}`

  return (
    <MotionConfig reducedMotion="user">
      <LayoutGroup id={highlightId}>
        <div
          ref={rail}
          role="tablist"
          aria-label={compact ? 'Task status' : 'Settings'}
          className={cn(
            'animated-tabs relative grid items-stretch rounded-full p-1 text-muted-foreground max-w-full w-full',
            containerClassName
          )}
          data-compact={compact || undefined}
          style={{
            // 页签等宽铺满；紧凑模式下选中列至少容纳图标 + 完整文字，其余列平分剩余宽度
            gridTemplateColumns: tabs
              .map((tab) =>
                compact && tab.value === activeValue ? 'minmax(max-content, 1fr)' : 'minmax(0, 1fr)'
              )
              .join(' ')
          }}
        >
          {tabs.map((tab, index) => {
            const icon = tab.icon
            const isActive = activeValue === tab.value
            const showLabel = !compact || isActive
            const tone = isActive ? 'text-foreground' : 'text-muted-foreground'
            return (
              <motion.button
                key={tab.value}
                layout={compact}
                transition={{ default: PRESS, layout: TAB_SPRING }}
                whileTap={{ scale: 0.97 }}
                type="button"
                role="tab"
                tabIndex={isActive ? 0 : -1}
                onKeyDown={(event) => {
                  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                  event.preventDefault()
                  const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
                  const step = (event.key === 'ArrowRight') !== rtl ? 1 : -1
                  const target = (index + step + tabs.length) % tabs.length
                  const next = rail.current?.querySelectorAll('button')[target]
                  next?.focus({ preventScroll: true })
                  next?.click()
                }}
                onClick={(event) => {
                  // 图标动画只在点击时播放一次
                  if (icon) playIcon(event.currentTarget, icon)
                  onTabChange(tab.value)
                }}
                className={cn(
                  'relative flex items-center justify-center gap-1.5 rounded-full px-2 py-1.5 text-sm font-medium min-w-0',
                  tabClassName
                )}
                style={{ borderRadius: 9999 }}
                title={showLabel ? undefined : tab.title}
                aria-label={tab.title}
                aria-selected={isActive}
              >
                {/* 选中背景随选中页签一起布局，不再单独测量位置 */}
                {isActive && (
                  <motion.span
                    layoutId="highlight"
                    data-tab-highlight=""
                    aria-hidden="true"
                    className={cn(
                      'absolute top-0 left-0 rounded-full pointer-events-none h-full w-full',
                      activeTabClassName
                    )}
                    style={{
                      borderRadius: 9999
                    }}
                    transition={TAB_SPRING}
                  />
                )}
                {icon && (
                  <motion.span
                    layout={compact ? 'position' : false}
                    transition={TAB_SPRING}
                    className={cn('relative shrink-0 transition-colors duration-200', tone)}
                  >
                    <span data-tab-icon="" className="flex">
                      <SFSymbol name={icon} />
                    </span>
                  </motion.span>
                )}
                {showLabel && (
                  <motion.span
                    layout={compact ? 'position' : false}
                    initial={compact ? { opacity: 0, filter: 'blur(2px)' } : false}
                    animate={{ opacity: 1, filter: 'blur(0px)' }}
                    transition={{ default: LABEL_ENTER, layout: TAB_SPRING }}
                    className={cn(
                      'relative min-w-0 transition-colors duration-200',
                      compact ? 'truncate' : 'whitespace-normal wrap-anywhere',
                      tone
                    )}
                  >
                    {tab.title}
                  </motion.span>
                )}
              </motion.button>
            )
          })}
        </div>
      </LayoutGroup>
    </MotionConfig>
  )
}
