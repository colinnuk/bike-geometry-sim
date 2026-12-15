import { useId } from 'react'
import type { FieldConfig } from '../editing/fields'
import NumberInput from './NumberInput'

interface Props {
  config: FieldConfig
  value: number
  onChange: (value: number) => void
  error?: string
  /** Runs the slider from max on the left to min on the right. */
  reversed?: boolean
}

/**
 * A range slider (live, every input event) plus a number field that commits on
 * blur or Enter. Clamping to the range happens in the working-copy reducer.
 */
export default function InputControl({ config, value, onChange, error, reversed }: Props) {
  const id = useId()

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <label
          id={`${id}-label`}
          htmlFor={`${id}-number`}
          className="text-sm text-slate-700 dark:text-slate-300"
        >
          {config.label}
        </label>
        <span className="flex items-center gap-1">
          <NumberInput
            id={`${id}-number`}
            aria-labelledby={`${id}-label`}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            min={config.min}
            max={config.max}
            step={config.step}
            value={value}
            onChange={onChange}
            className="w-20 rounded border border-slate-300 px-1 py-0.5 text-right text-sm tabular-nums dark:border-slate-600"
          />
          <span className="min-w-6 text-xs text-slate-500 dark:text-slate-400">{config.unit}</span>
        </span>
      </div>
      <input
        type="range"
        dir={reversed ? 'rtl' : undefined}
        aria-labelledby={`${id}-label`}
        min={config.min}
        max={config.max}
        step={config.step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full"
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}
