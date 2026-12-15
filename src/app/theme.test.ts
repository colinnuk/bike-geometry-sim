import { describe, expect, it } from 'vitest'
import {
  THEME_STORAGE_KEY,
  osPrefersDark,
  readThemePreference,
  resolveTheme,
  writeThemePreference,
} from './theme'

describe('theme preference storage', () => {
  it('is System when nothing is stored', () => {
    expect(readThemePreference()).toBe('system')
  })

  it('is System when the stored value is unknown', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'purple')
    expect(readThemePreference()).toBe('system')
  })

  it('is System when storage throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
    }
    vi.stubGlobal('localStorage', broken)
    try {
      expect(readThemePreference()).toBe('system')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each(['system', 'light', 'dark'] as const)('round-trips %s', (pref) => {
    writeThemePreference(pref)
    expect(localStorage.getItem('bike-geometry-sim:theme')).toBe(pref)
    expect(readThemePreference()).toBe(pref)
  })

  it('is kept apart from the saved session', () => {
    writeThemePreference('dark')
    expect(localStorage.getItem('bike-geometry-sim:session')).toBeNull()
  })
})

describe('resolveTheme', () => {
  it.each([
    ['system', false, 'light'],
    ['system', true, 'dark'],
    ['light', false, 'light'],
    ['light', true, 'light'],
    ['dark', false, 'dark'],
    ['dark', true, 'dark'],
  ] as const)('%s with OS dark=%s is %s', (pref, prefersDark, resolved) => {
    expect(resolveTheme(pref, prefersDark)).toBe(resolved)
  })
})

describe('osPrefersDark', () => {
  it('is false when matchMedia is missing', () => {
    expect(window.matchMedia).toBeUndefined()
    expect(osPrefersDark()).toBe(false)
  })

  it('follows the dark colour-scheme query', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-color-scheme: dark)',
    }))
    try {
      expect(osPrefersDark()).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
