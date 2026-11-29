'use client'

import { LayoutGroup, MotionConfig, motion, type Transition } from 'motion/react'
import type { ForwardRefExoticComponent, HTMLAttributes, RefAttributes } from 'react'
import { useId, useRef } from 'react'
import { cn } from '@/lib/utils'

// ========== Tab 条（受控） ==========
// 胶囊页签：外层、选中背景和按钮使用完整圆角，颜色保持不变

export interface AnimatedTabIconHandle {
  startAnimation: () => void
  stopAnimation: () => void
}

export type AnimatedTabIcon = ForwardRefExoticComponent<
  HTMLAttributes<HTMLDivElement> & { size?: number } & RefAttributes<AnimatedTabIconHandle>
>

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
  containerClassName,
  activeTabClassName,
  tabClassName
}: AnimatedTabsProps): React.JSX.Element {
  // 每个页签都有图标时进入紧凑模式：未选中只显示图标，选中才展开文字
  const compact = tabs.length > 0 && tabs.every((tab) => tab.icon)
  const highlightId = `tab-highlight-${useId()}`
  const iconRefs = useRef<(AnimatedTabIconHandle | null)[]>([])

  return (
    <MotionConfig reducedMotion="user">
      <LayoutGroup id={highlightId}>
        <div
          className={cn(
            'animated-tabs relative grid items-stretch rounded-full p-1 text-muted-foreground max-w-full w-full',
            containerClassName
          )}
          data-compact={compact || undefined}
          style={{
            background: 'rgba(0, 0, 0, 0.04)',
            border: 'none',
            // 页签等宽铺满；紧凑模式下选中列至少容纳图标 + 完整文字，其余列平分剩余宽度
            gridTemplateColumns: tabs
              .map((tab) =>
                compact && tab.value === activeValue ? 'minmax(max-content, 1fr)' : 'minmax(0, 1fr)'
              )
              .join(' ')
          }}
        >
          {tabs.map((tab, index) => {
            const Icon = tab.icon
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
                onClick={() => {
                  // 图标动画只在点击时播放一次
                  iconRefs.current[index]?.startAnimation()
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
                      borderRadius: 9999,
                      background: 'rgba(255, 255, 255, 0.45)',
                      boxShadow: '0 0.5px 1px rgba(0,0,0,0.03)'
                    }}
                    transition={TAB_SPRING}
                  />
                )}
                {Icon && (
                  <motion.span
                    layout={compact ? 'position' : false}
                    transition={TAB_SPRING}
                    className="relative shrink-0"
                  >
                    <Icon
                      ref={(handle) => {
                        iconRefs.current[index] = handle
                      }}
                      size={16}
                      className={cn('transition-colors duration-200', tone)}
                    />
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
