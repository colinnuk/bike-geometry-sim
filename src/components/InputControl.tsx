import { useId, useState } from 'react'
import type { FieldConfig } from '../editing/fields'

interface Props {
  config: FieldConfig
  value: number
  onChange: (value: number) => void
  error?: string
}

/**
 * A range slider (live, every input event) plus a number field that commits on
 * blur or Enter. Clamping to the range happens in the working-copy reducer.
 */
export default function InputControl({ config, value, onChange, error }: Props) {
  const id = useId()
  // While the rider is typing, the field shows their draft instead of `value`.
  const [draft, setDraft] = useState<string | null>(null)

  const commit = () => {
    if (draft === null) return
    const parsed = Number(draft)
    if (draft.trim() !== '' && Number.isFinite(parsed)) onChange(parsed)
    setDraft(null)
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <label id={`${id}-label`} htmlFor={`${id}-number`} className="text-sm text-slate-700">
          {config.label}
        </label>
        <span className="flex items-center gap-1">
          <input
            id={`${id}-number`}
            type="number"
            aria-labelledby={`${id}-label`}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            min={config.min}
            max={config.max}
            step={config.step}
            value={draft ?? value}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
            }}
            className="w-20 rounded border border-slate-300 px-1 py-0.5 text-right text-sm tabular-nums"
          />
          <span className="w-6 text-xs text-slate-500">{config.unit}</span>
        </span>
      </div>
      <input
        type="range"
        aria-labelledby={`${id}-label`}
        min={config.min}
        max={config.max}
        step={config.step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full"
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}
