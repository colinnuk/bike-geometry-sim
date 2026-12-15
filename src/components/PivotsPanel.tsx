import { useId } from 'react'
import { POINT_LIMIT, type LinkageError, type WorkingCopyAction } from '../editing/workingCopy'
import type { Point } from '../library/bikeSchema'
import NumberInput from './NumberInput'

interface Props {
  /** Reference coordinates: top-out, default chips. */
  points: Record<string, Point>
  /** Shown under the point that caused it, or atop the panel for anything but the shock. */
  error: LinkageError | null
  onChange: (action: Extract<WorkingCopyAction, { type: 'setPoint' }>) => void
}

const AXES = ['x', 'y'] as const

/** An x/y field pair for every suspension point (file-backed). */
export default function PivotsPanel({ points, error, onChange }: Props) {
  const id = useId()
  const cause = error?.cause
  const errorAt = (point: string) =>
    cause?.kind === 'point' && cause.point === point ? error!.message : undefined
  const panelError = error && cause?.kind !== 'point' && cause?.kind !== 'shock'

  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-2">
      <h2 id={`${id}-heading`} className="text-sm font-semibold">
        Pivots
      </h2>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        mm from the BB, at top-out with default chips.
      </p>
      {panelError && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error.message}
        </p>
      )}
      {Object.entries(points).map(([point, at]) => {
        const message = errorAt(point)
        return (
          <div key={point} className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="truncate text-sm text-slate-700 dark:text-slate-300">{point}</span>
              <span className="flex items-center gap-1">
                {AXES.map((axis) => (
                  <NumberInput
                    key={axis}
                    aria-label={`${point} ${axis}`}
                    aria-invalid={message ? true : undefined}
                    aria-describedby={message ? `${id}-${point}-error` : undefined}
                    min={-POINT_LIMIT}
                    max={POINT_LIMIT}
                    step={0.1}
                    value={at[axis]}
                    onChange={(value) => onChange({ type: 'setPoint', point, axis, value })}
                    className="w-20 rounded border border-slate-300 px-1 py-0.5 text-right text-sm tabular-nums dark:border-slate-600"
                  />
                ))}
              </span>
            </div>
            {message && (
              <p
                id={`${id}-${point}-error`}
                role="alert"
                className="text-xs text-red-600 dark:text-red-400"
              >
                {message}
              </p>
            )}
          </div>
        )
      })}
    </section>
  )
}
