import { useId, useState } from 'react'
import type { FieldConfig } from '../editing/fields'
import { CHAINRING_RANGE } from '../editing/workingCopy'
import type { Suspension } from '../library/bikeSchema'
import InputControl from './InputControl'

interface Props {
  drivetrain: Suspension['drivetrain']
  onChainring: (teeth: number) => void
  /** Teeth as typed: any order, possibly out of range. */
  onCogs: (cogs: number[]) => void
  /** The cog the chain is drawn on and the per-cog charts pick out (teeth). */
  plotted: number | null
  onPlotted: (cog: number) => void
}

const CHAINRING: FieldConfig = { label: 'Chainring', ...CHAINRING_RANGE, unit: 'T' }

const formatCogs = (cogs: readonly number[]) => cogs.join(', ')

/** Chainring and cassette (file-backed) and the plotted cog (session state). */
export default function DrivetrainPanel({
  drivetrain,
  onChainring,
  onCogs,
  plotted,
  onPlotted,
}: Props) {
  const id = useId()
  // While the rider is typing, the field shows their draft instead of the cogs.
  const [draft, setDraft] = useState<string | null>(null)

  const commit = () => {
    if (draft === null) return
    const cogs = draft
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number)
      .filter(Number.isFinite)
    if (cogs.length > 0) onCogs(cogs)
    setDraft(null)
  }

  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-3">
      <h2 id={`${id}-heading`} className="text-sm font-semibold">
        Drivetrain
      </h2>
      <InputControl config={CHAINRING} value={drivetrain.chainring} onChange={onChainring} />
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`${id}-cogs`} className="text-sm text-slate-700 dark:text-slate-300">
          Cogs
        </label>
        <input
          id={`${id}-cogs`}
          type="text"
          inputMode="numeric"
          value={draft ?? formatCogs(drivetrain.cogs)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
          className="w-48 rounded border border-slate-300 px-1 py-0.5 text-right text-sm tabular-nums dark:border-slate-600"
        />
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm text-slate-700 dark:text-slate-300">Plotted cog</legend>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-slate-700 tabular-nums dark:text-slate-300">
          {drivetrain.cogs.map((cog) => (
            <label key={cog} className="flex items-center gap-1">
              <input
                type="radio"
                name={`${id}-plotted-cog`}
                checked={cog === plotted}
                onChange={() => onPlotted(cog)}
              />
              {cog}T
            </label>
          ))}
        </div>
      </fieldset>
    </section>
  )
}
