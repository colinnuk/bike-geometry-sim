import { useState } from 'react'
import type { ConstraintResidual } from '../../tracing/fit'
import type { DistanceConstraint } from '../../tracing/traceSchema'
import { BUTTON, FIELD, signedMm } from './format'

interface Props {
  constraints: readonly DistanceConstraint[]
  /** Per constraint after the fit; null until the points can be fitted. */
  residuals: readonly ConstraintResidual[] | null
  names: readonly string[]
  onAdd: (constraint: DistanceConstraint) => void
  onRemove: (index: number) => void
}

/** Known distances between points, which the fit honours to within their tolerance. */
export default function ConstraintsPanel({
  constraints,
  residuals,
  names,
  onAdd,
  onRemove,
}: Props) {
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [length, setLength] = useState('')
  const [tolerance, setTolerance] = useState('1')
  const parsed = { length: Number(length), tolerance: Number(tolerance) }
  const valid =
    names.includes(a) &&
    names.includes(b) &&
    a !== b &&
    length.trim() !== '' &&
    parsed.length > 0 &&
    parsed.tolerance > 0

  const pick = (label: string, value: string, onChange: (value: string) => void) => (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={FIELD}
    >
      <option value="">{label}…</option>
      {names.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </select>
  )

  return (
    <section aria-labelledby="trace-constraints" className="flex flex-col gap-2">
      <h3 id="trace-constraints" className="font-medium">
        Constraints
      </h3>
      <div className="grid grid-cols-2 gap-1 text-sm">
        {pick('From', a, setA)}
        {pick('To', b, setB)}
        <input
          type="number"
          aria-label="Length"
          placeholder="Length mm"
          min={0}
          step={0.1}
          value={length}
          onChange={(e) => setLength(e.target.value)}
          className={FIELD}
        />
        <input
          type="number"
          aria-label="Tolerance"
          title="Tolerance, mm"
          min={0}
          step={0.1}
          value={tolerance}
          onChange={(e) => setTolerance(e.target.value)}
          className={FIELD}
        />
      </div>
      <button
        type="button"
        disabled={!valid}
        onClick={() => {
          onAdd({ a, b, length: parsed.length, tolerance: parsed.tolerance })
          setLength('')
        }}
        className={BUTTON}
      >
        Add constraint
      </button>
      {constraints.length > 0 && (
        <table className="text-sm tabular-nums">
          <tbody>
            {constraints.map((c, i) => {
              const residual = residuals?.[i]
              return (
                <tr key={i}>
                  <th scope="row" className="pr-2 text-left font-normal">
                    {c.a}–{c.b}
                  </th>
                  <td className="pr-2 whitespace-nowrap">
                    {c.length} ± {c.tolerance} mm
                  </td>
                  <td className="pr-2 text-right whitespace-nowrap">
                    {residual ? signedMm(residual.residual) : '—'}
                  </td>
                  <td>
                    <button
                      type="button"
                      aria-label={`Remove ${c.a}–${c.b} constraint`}
                      onClick={() => onRemove(i)}
                      className="px-1 text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
                    >
                      ×
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </section>
  )
}
