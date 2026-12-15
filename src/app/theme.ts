/**
 * The light/dark theme: an app preference kept in its own localStorage key,
 * apart from the saved session, so it never travels with a bike.
 *
 * KEEP IN STEP with the pre-paint script in index.html, which copies the key,
 * the fallback to System and the resolution so a dark reload doesn't flash.
 */
import { useEffect, useState } from 'react'

export type ThemePreference = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'bike-geometry-sim:theme'

const DARK_QUERY = '(prefers-color-scheme: dark)'

function isPreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark'
}

/** The stored preference; System when it's missing, unknown or unreadable. */
export function readThemePreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return isPreference(stored) ? stored : 'system'
  } catch {
    return 'system'
  }
}

/** Saves the preference; storage errors are ignored. */
export function writeThemePreference(pref: ThemePreference): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, pref)
  } catch {
    // Blocked or full storage: the choice just won't survive a reload.
  }
}

export function resolveTheme(pref: ThemePreference, prefersDark: boolean): ResolvedTheme {
  if (pref === 'system') return prefersDark ? 'dark' : 'light'
  return pref
}

function darkQuery(): MediaQueryList | null {
  try {
    return typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null
  } catch {
    return null
  }
}

/** Whether the OS prefers dark; false where matchMedia is missing. */
export function osPrefersDark(): boolean {
  return darkQuery()?.matches ?? false
}

export function applyTheme(resolved: ResolvedTheme): void {
  document.documentElement.classList.toggle('dark', resolved === 'dark')
}

/**
 * The theme preference and its setter. Applies the resolved theme to <html>,
 * and while on System follows OS theme changes. Use once, at the top of the app.
 */
export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(readThemePreference)

  useEffect(() => {
    applyTheme(resolveTheme(preference, osPrefersDark()))
    if (preference !== 'system') return
    const query = darkQuery()
    if (!query?.addEventListener) return
    const follow = (event: MediaQueryListEvent) => applyTheme(event.matches ? 'dark' : 'light')
    query.addEventListener('change', follow)
    return () => query.removeEventListener('change', follow)
  }, [preference])

  const setPreference = (pref: ThemePreference) => {
    writeThemePreference(pref)
    setPreferenceState(pref)
  }

  return { preference, setPreference }
}
