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
  /** The cogs the per-cog charts plot (teeth). */
  plotted: readonly number[]
  onPlotted: (cogs: number[]) => void
}

const CHAINRING: FieldConfig = { label: 'Chainring', ...CHAINRING_RANGE, step: 1, unit: 'T' }

const formatCogs = (cogs: readonly number[]) => cogs.join(', ')

/** Chainring and cassette (file-backed) and which cogs the charts plot (session state). */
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

  const toggle = (cog: number) =>
    onPlotted(
      plotted.includes(cog)
        ? plotted.filter((c) => c !== cog)
        : [...plotted, cog].sort((a, b) => a - b),
    )

  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-3">
      <h2 id={`${id}-heading`} className="text-sm font-semibold">
        Drivetrain
      </h2>
      <InputControl config={CHAINRING} value={drivetrain.chainring} onChange={onChainring} />
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`${id}-cogs`} className="text-sm text-slate-700">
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
          className="w-48 rounded border border-slate-300 px-1 py-0.5 text-right text-sm tabular-nums"
        />
      </div>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm text-slate-700">Plotted cogs</legend>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-slate-700 tabular-nums">
          {drivetrain.cogs.map((cog) => {
            const checked = plotted.includes(cog)
            return (
              <label key={cog} className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={checked}
                  // At least one cog stays plotted.
                  disabled={checked && plotted.length === 1}
                  onChange={() => toggle(cog)}
                />
                {cog}T
              </label>
            )
          })}
        </div>
      </fieldset>
    </section>
  )
}
