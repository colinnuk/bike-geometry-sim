import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => {
  cleanup()
  // The app saves its session; each test opens on a fresh one.
  if (typeof localStorage !== 'undefined') localStorage.clear()
  // Nor does the theme leak between tests.
  if (typeof document !== 'undefined') document.documentElement.classList.remove('dark')
})
