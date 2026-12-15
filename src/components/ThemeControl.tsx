import type { ThemePreference } from '../app/theme'

const OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

interface Props {
  preference: ThemePreference
  onChange: (pref: ThemePreference) => void
}

/** A compact System / Light / Dark segmented control. */
export default function ThemeControl({ preference, onChange }: Props) {
  return (
    <div
      role="group"
      aria-label="Theme"
      className="flex shrink-0 overflow-hidden rounded border border-slate-300 text-xs dark:border-slate-600"
    >
      {OPTIONS.map(({ value, label }) => {
        const active = preference === value
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(value)}
            className={`px-1.5 py-0.5 not-first:border-l not-first:border-slate-300 dark:not-first:border-slate-600 ${
              active
                ? 'bg-slate-200 font-medium dark:bg-slate-700'
                : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}
