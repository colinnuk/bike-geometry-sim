import { z } from 'zod'

/** Empty, or a URL the trace format accepts. */
export const urlOrEmpty = (text: string) =>
  text.trim() === '' || z.url().safeParse(text.trim()).success
export const notEmpty = (text: string) => text !== ''

/** A length in mm to 0.1, signed with a true minus (or a plus) so the direction reads. */
export function signedMm(value: number) {
  const rounded = Math.round(value * 10) / 10
  return `${rounded < 0 ? '−' : '+'}${Math.abs(rounded).toFixed(1)} mm`
}

export function mm(value: number) {
  return `${value.toFixed(1)} mm`
}

/** Rounds to the fields' 0.1 mm. */
export function tenth(value: number) {
  return Math.round(value * 10) / 10 + 0
}

export const FIELD =
  'w-full rounded border border-slate-300 px-1 py-0.5 text-sm tabular-nums disabled:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:disabled:bg-slate-800'
export const BUTTON =
  'rounded border border-slate-300 px-2 py-0.5 text-sm enabled:hover:bg-slate-100 disabled:opacity-50 aria-pressed:bg-blue-100 aria-pressed:border-blue-400 dark:border-slate-600 dark:enabled:hover:bg-slate-800 dark:aria-pressed:border-blue-500 dark:aria-pressed:bg-blue-950'
/** A file input whose "Choose File" part looks like the other buttons, so it reads as clickable. */
export const FILE_INPUT =
  'text-sm text-slate-600 file:mr-2 file:cursor-pointer file:rounded file:border file:border-slate-300 file:bg-white file:px-2 file:py-0.5 file:text-sm file:text-slate-900 hover:file:bg-slate-100 dark:text-slate-400 dark:file:border-slate-600 dark:file:bg-slate-900 dark:file:text-slate-100 dark:hover:file:bg-slate-800'
