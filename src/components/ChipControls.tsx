import { useId } from 'react'
import type { Chip } from '../library/bikeSchema'
import type { ChipSelection } from '../suspension/kinematics'

interface Props {
  chips: Chip[]
  selection: ChipSelection
  onChange: (chip: string, position: string) => void
}

/** One select per flip chip. Renders nothing for a bike without chips. */
export default function ChipControls({ chips, selection, onChange }: Props) {
  const id = useId()
  if (chips.length === 0) return null
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-semibold">Flip chips</legend>
      {chips.map((chip) => (
        <div
          key={chip.id}
          className="flex items-center justify-between gap-2 text-sm text-slate-700"
        >
          <label htmlFor={`${id}-${chip.id}`}>{chip.label}</label>
          <select
            id={`${id}-${chip.id}`}
            value={selection[chip.id] ?? chip.default}
            onChange={(e) => onChange(chip.id, e.target.value)}
            className="w-40 rounded border border-slate-300 px-1 py-0.5"
          >
            {chip.positions.map((position) => (
              <option key={position.id} value={position.id}>
                {position.label}
              </option>
            ))}
          </select>
        </div>
      ))}
    </fieldset>
  )
}
