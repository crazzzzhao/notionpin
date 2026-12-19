import type { CreateFromNamedImageOptions, NativeImage, Rectangle } from 'electron'

// Public SF Symbols available by Ventura 13.0. Keep the native lookup list
// fixed so the page never needs access to Electron's nativeImage API.
const weights = {
  'square.grid.2x2': 'light',
  'circle.dashed': 'semibold',
  alarm: 'regular',
  'clock.badge.checkmark': 'medium',
  'arrow.clockwise': 'semibold',
  'chevron.up': 'medium',
  'chevron.down': 'medium',
  'chevron.left': 'semibold',
  'chevron.right': 'semibold',
  xmark: 'medium',
  checkmark: 'semibold',
  'arrow.up.right': 'medium',
  'slider.horizontal.3': 'medium',
  'checkmark.circle': 'regular',
  'xmark.circle': 'regular',
  'exclamationmark.circle': 'regular',
  'exclamationmark.triangle': 'medium',
  'arrow.triangle.2.circlepath': 'regular',
  tray: 'regular',
  powerplug: 'regular',
  'minus.circle': 'medium',
  eye: 'regular',
  'eye.slash': 'regular',
  'doc.on.doc': 'regular',
  textformat: 'medium',
  calendar: 'regular',
  lightbulb: 'regular',
  stopwatch: 'regular'
} as const satisfies Record<string, CreateFromNamedImageOptions['weight']>

export type SymbolName = keyof typeof weights
export type SymbolImages = Partial<Record<SymbolName, string>>

const alternatives: Partial<Record<SymbolName, string>> = {
  'clock.badge.checkmark': 'checkmark.circle',
  'circle.dashed': 'circle',
  powerplug: 'bolt.slash',
  'arrow.triangle.2.circlepath': 'arrow.clockwise',
  'slider.horizontal.3': 'gearshape'
}

// Equivalent image sizes inside a 16px control glyph. The thin grid outlines
// need less enlargement than the narrow body of the clockwise arrow.
const opticalSizes: Partial<Record<SymbolName, number>> = {
  'arrow.clockwise': 18,
  'square.grid.2x2': 17,
  'circle.dashed': 17,
  // The trailing badge makes Done wider. Match the alarm's visible height
  // while leaving a little clearance around the checkmark.
  'clock.badge.checkmark': 17.5,
  'slider.horizontal.3': 17
}

type SymbolImage = Pick<NativeImage, 'isEmpty' | 'toDataURL'>
export type SymbolSource = SymbolImage &
  Pick<NativeImage, 'getSize'> & { crop: (rect: Rectangle) => SymbolImage }
type Lookup = (name: string, options: CreateFromNamedImageOptions) => SymbolSource

// Trim the measured padding symmetrically to retain the rotation centre.
// Keeping the mask within its box preserves Chromium's downsampling at 1x.
function trimPadding(image: SymbolSource, size: number): SymbolImage {
  const { width, height } = image.getSize()
  const inset = Math.round((Math.max(width, height) * (size - 16)) / (2 * size))
  if (!inset || Math.min(width, height) <= 2 * inset) return image
  return image.crop({ x: inset, y: inset, width: width - inset * 2, height: height - inset * 2 })
}

// Rasterize once at 4× the 16px box for Retina displays and zoom.
export function loadSymbols(lookup: Lookup): SymbolImages {
  const images: SymbolImages = {}
  for (const name of Object.keys(weights) as SymbolName[]) {
    for (const candidate of [name, alternatives[name]]) {
      if (!candidate) continue
      try {
        const image = lookup(candidate, { pointSize: 64, weight: weights[name] })
        if (image.isEmpty()) continue
        const size = candidate === name && opticalSizes[name]
        const url = (size ? trimPadding(image, size) : image).toDataURL()
        if (!url.startsWith('data:image/png;base64,') || url.endsWith(',')) continue
        images[name] = url
        break
      } catch {
        // A missing symbol must not prevent the other preload APIs from loading.
      }
    }
  }
  return images
}
