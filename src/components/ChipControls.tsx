import { useId } from 'react'
import type { Chip } from '../library/bikeSchema'
import type { ChipSelection } from '../suspension/kinematics'

interface Props {
  chips: Chip[]
  selection: ChipSelection
  /** A pivot or shock edit has broken the linkage: the chips can't change until it's fixed. */
  locked?: boolean
  onChange: (chip: string, position: string) => void
}

/** One select per flip chip. Renders nothing for a bike without chips. */
export default function ChipControls({ chips, selection, locked = false, onChange }: Props) {
  const id = useId()
  if (chips.length === 0) return null
  return (
    <fieldset className="flex flex-col gap-2" disabled={locked}>
      <legend className="mb-1 text-sm font-semibold">Flip chips</legend>
      {chips.map((chip) => (
        <div
          key={chip.id}
          className="flex items-center justify-between gap-2 text-sm text-slate-700 dark:text-slate-300"
        >
          <label htmlFor={`${id}-${chip.id}`}>{chip.label}</label>
          <select
            id={`${id}-${chip.id}`}
            value={selection[chip.id] ?? chip.default}
            onChange={(e) => onChange(chip.id, e.target.value)}
            className="w-40 rounded border border-slate-300 px-1 py-0.5 disabled:opacity-50 dark:border-slate-600"
          >
            {chip.positions.map((position) => (
              <option key={position.id} value={position.id}>
                {position.label}
              </option>
            ))}
          </select>
        </div>
      ))}
      {locked && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Fix the linkage error to change the chips.
        </p>
      )}
    </fieldset>
  )
}
