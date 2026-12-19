import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const sourceRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

describe('single-owner macOS window surface', () => {
  it('leaves the outer clip, blur and shadow to the native window and its squircle mask', () => {
    const css = readFileSync(join(sourceRoot, 'renderer/src/globals.css'), 'utf8')
    const surface = css.match(/^\.window-surface\s*\{([^}]+)\}/m)?.[1]
    expect(surface).toBeDefined()
    expect(surface).not.toMatch(/border-radius|backdrop-filter|mask-image|box-shadow/)
    const base = readFileSync(join(sourceRoot, 'renderer/src/assets/main.css'), 'utf8')
    expect(base.match(/body\s*\{([^}]+)\}/)?.[1]).not.toContain('border-radius')
    const main = readFileSync(join(sourceRoot, 'main/index.ts'), 'utf8')
    // System corners stay as the fallback whenever the squircle addon is unavailable.
    expect(main).toContain('roundedCorners: !windowShape')
    expect(main).toContain("vibrancy: 'sidebar'")
    // One native mask clips both the glass and the web contents; no CSS outline can drift.
    const shape = readFileSync(join(sourceRoot, 'main/windowShape.ts'), 'utf8')
    expect(shape).not.toContain('insertCSS')
    expect(css).not.toContain('mask-box-image')
    const addon = readFileSync(join(sourceRoot, '../native/window-shape/window_shape.mm'), 'utf8')
    expect(addon).toContain('effectView.maskImage = mask')
    // Sheet dimming is a sibling of the web content. Clip their shared frame
    // and release that clip for the collapsed artwork.
    expect(addon).toContain('frame = contentView.superview.layer')
    expect(addon).toContain('self.clipLayer.mask = self.contentMask')
    expect(addon).toContain('self.clipLayer.mask = nil')
  })

  it('keeps collapsed content mounted but inaccessible, with a short opacity-only transition', () => {
    const css = readFileSync(join(sourceRoot, 'renderer/src/globals.css'), 'utf8')
    const app = readFileSync(join(sourceRoot, 'renderer/src/App.tsx'), 'utf8')
    expect(css).toContain('transition: opacity 150ms ease-out')
    expect(css).toMatch(
      /prefers-reduced-motion: reduce[\s\S]*?\.window-content\s*\{\s*transition: none/
    )
    expect(app).toContain('inert={isCollapsed}')
    expect(app).toContain('aria-hidden={isCollapsed}')
    expect(app).toContain('aria-expanded={!isCollapsed}')
    expect(app).not.toContain('onTransitionEnd')
    expect(app).not.toContain('showMain &&')
  })
})
