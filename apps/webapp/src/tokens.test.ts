import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// tokens.ts is the only place colors and pixel sizes may be written down.
const SRC = join(import.meta.dirname)
const ALLOWED = new Set(['tokens.ts'])
const SKIP_DIRS = new Set(['generated', 'test'])
const HEX = /#[0-9a-fA-F]{3,8}\b/
const PX = /\b\d+(\.\d+)?px\b/
const RGB = /\b(rgba?|hsla?)\(/

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return SKIP_DIRS.has(name) ? [] : sourceFiles(path)
    return /\.(tsx?|css)$/.test(name) && !name.endsWith('.test.ts') && !name.endsWith('.test.tsx') ? [path] : []
  })
}

describe('design tokens', () => {
  const files = sourceFiles(SRC).filter((f) => !ALLOWED.has(relative(SRC, f)))

  it('finds source files to check', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files.map((f) => [relative(SRC, f), f]))('%s has no hex colors or px sizes', (_name, file) => {
    const offending = readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => HEX.test(line) || PX.test(line) || RGB.test(line))
    expect(offending).toEqual([])
  })
})
