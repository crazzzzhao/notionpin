export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface WindowTransitionOptions {
  animate?: boolean
}

export function parseCollapseRequest(
  collapsed: unknown,
  options: unknown
): { collapsed: boolean; animate: boolean } {
  if (
    typeof collapsed !== 'boolean' ||
    (options !== undefined &&
      (options === null ||
        typeof options !== 'object' ||
        Array.isArray(options) ||
        Object.keys(options).some((key) => key !== 'animate') ||
        ('animate' in options && typeof options.animate !== 'boolean')))
  ) {
    throw new Error('Invalid window transition')
  }

  return { collapsed, animate: (options as WindowTransitionOptions | undefined)?.animate ?? true }
}

// Renderer coordinates are CSS pixels. AppKit uses points regardless of Retina scale.
export function glassBounds(input: unknown, zoom: number): WindowBounds {
  if (!input || typeof input !== 'object') throw new Error('Invalid glass bounds')
  const { x, y, width, height } = input as WindowBounds
  if (
    ![x, y, width, height].every((n) => Number.isFinite(n) && Math.abs(n) <= 16384) ||
    width <= 0 ||
    height <= 0 ||
    height > 256
  )
    throw new Error('Invalid glass bounds')
  return { x: x * zoom, y: y * zoom, width: width * zoom, height: height * zoom }
}
