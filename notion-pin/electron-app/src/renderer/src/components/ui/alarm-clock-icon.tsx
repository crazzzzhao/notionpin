import type { Variants } from 'motion/react'
import { motion, useAnimation, useReducedMotion } from 'motion/react'
import type { HTMLAttributes } from 'react'
import { forwardRef, useCallback, useImperativeHandle, useRef } from 'react'

import { cn } from '@/lib/utils'

export interface AlarmClockIconHandle {
  startAnimation: () => void
  stopAnimation: () => void
}

interface AlarmClockIconProps extends HTMLAttributes<HTMLDivElement> {
  size?: number
}

const SETTLE_SPRING = {
  duration: 0.2,
  type: 'spring',
  stiffness: 200,
  damping: 25
} as const

const SHAKE = {
  duration: 0.3,
  ease: 'linear'
} as const

const PATH_VARIANTS: Variants = {
  normal: {
    y: 0,
    x: 0,
    transition: SETTLE_SPRING
  },
  animate: {
    y: -1.5,
    x: [-1, 1, -1, 1, -1, 0],
    transition: { y: SETTLE_SPRING, x: SHAKE }
  }
}

const SECONDARY_PATH_VARIANTS: Variants = {
  normal: {
    y: 0,
    x: 0,
    transition: SETTLE_SPRING
  },
  animate: {
    y: -2.5,
    x: [-2, 2, -2, 2, -2, 0],
    transition: { y: SETTLE_SPRING, x: SHAKE }
  }
}

const BODY_PATHS = [
  'M18 20.5L19.5 22',
  'M6 20.5L4.5 22',
  'M21 13C21 17.968 16.968 22 12 22C7.032 22 3 17.968 3 13C3 8.032 7.032 4 12 4C16.968 4 21 8.032 21 13Z',
  'M15.339 15.862L12.549 14.197C12.063 13.909 11.667 13.216 11.667 12.649V8.95898'
]

const BELL_PATHS = ['M18 2L21.747 5.31064', 'M6 2L2.25304 5.31064']

const AlarmClockIcon = forwardRef<AlarmClockIconHandle, AlarmClockIconProps>(
  ({ onMouseEnter, onMouseLeave, className, size = 28, ...props }, ref) => {
    const controls = useAnimation()
    const isControlledRef = useRef(false)
    const reduceMotion = useReducedMotion()

    const start = useCallback(() => {
      // 点击触发：抖动一次后回到静止
      if (reduceMotion) return
      void controls
        .start('animate')
        .then(() => controls.start('normal'))
        .catch(() => {
          // ignore when interrupted by a new animation
        })
    }, [controls, reduceMotion])
    const stop = useCallback(() => {
      void controls.start('normal')
    }, [controls])

    useImperativeHandle(ref, () => {
      isControlledRef.current = true

      return {
        startAnimation: start,
        stopAnimation: stop
      }
    })

    const handleMouseEnter = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        if (isControlledRef.current) {
          onMouseEnter?.(e)
        } else {
          start()
        }
      },
      [start, onMouseEnter]
    )

    const handleMouseLeave = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        if (isControlledRef.current) {
          onMouseLeave?.(e)
        } else {
          stop()
        }
      },
      [stop, onMouseLeave]
    )

    return (
      <div
        className={cn(className)}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        {...props}
      >
        <svg
          aria-hidden="true"
          fill="none"
          height={size}
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="2"
          style={{ overflow: 'visible' }}
          viewBox="0 0 24 24"
          width={size}
          xmlns="http://www.w3.org/2000/svg"
        >
          {BODY_PATHS.map((d) => (
            <motion.path
              animate={controls}
              d={d}
              initial="normal"
              key={d}
              variants={PATH_VARIANTS}
            />
          ))}
          {BELL_PATHS.map((d) => (
            <motion.path
              animate={controls}
              d={d}
              initial="normal"
              key={d}
              variants={SECONDARY_PATH_VARIANTS}
            />
          ))}
        </svg>
      </div>
    )
  }
)

AlarmClockIcon.displayName = 'AlarmClockIcon'

export { AlarmClockIcon }
