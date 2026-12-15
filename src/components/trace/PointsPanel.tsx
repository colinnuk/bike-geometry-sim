import { useState } from 'react'
import type { Point } from '../../geometry/solve'
import type { Provenance } from '../../library/bikeSchema'
import { DEFAULT_CLICK_UNCERTAINTY } from '../../tracing/fit'
import { requiredPoints, type Ghost } from '../../tracing/ghosts'
import { linkedLandmark } from '../../tracing/linked'
import type { TopologyTemplate } from '../../tracing/templates'
import type { TraceProject } from '../../tracing/traceSchema'
import NumberInput from '../NumberInput'
import OptionalNumberInput from '../OptionalNumberInput'
import { BUTTON, FIELD, tenth } from './format'
import LinkageDiagram from './LinkageDiagram'

const SOURCES: Provenance['source'][] = ['photo', 'measured', 'typed', 'estimated']

interface Props {
  project: TraceProject
  /** The template the trace was started on, if any. */
  template: TopologyTemplate | null
  /** Every point clicked or typed. */
  names: readonly string[]
  /** The template's points, placed or not. */
  fromTemplate: readonly string[]
  /** The template's points neither clicked nor typed yet. */
  unplaced: readonly string[]
  /** Where each unplaced point shows until it's placed. */
  ghosts: Readonly<Record<string, Ghost>>
  /** Fitted positions, mm; empty until the photo is calibrated. */
  fitted: Readonly<Record<string, Point>>
  armed: string | null
  onArm: (point: string | null) => void
  onRemove: (point: string) => void
  onTyped: (point: string, at: Point | null) => void
  onProvenance: (point: string, provenance: Provenance) => void
}

/** Named points: click to place, type mm to override, and say how far each can be trusted. */
export default function PointsPanel({
  project,
  template,
  names,
  fromTemplate,
  unplaced,
  ghosts,
  fitted,
  armed,
  onArm,
  onRemove,
  onTyped,
  onProvenance,
}: Props) {
  const [name, setName] = useState('')
  const draft = name.trim()
  const taken = names.includes(draft)
  const required = project.topology ? requiredPoints(project.topology) : []
  // A new name being placed is cleared once its click lands.
  const [placing, setPlacing] = useState<string | null>(null)
  if (placing !== null && names.includes(placing)) {
    setPlacing(null)
    setName('')
  }

  return (
    <section aria-labelledby="trace-points" className="flex flex-col gap-2">
      <h3 id="trace-points" className="font-medium">
        Points
      </h3>
      <div className="flex gap-1">
        <input
          type="text"
          aria-label="New point"
          placeholder="e.g. mainPivot"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={FIELD}
        />
        <button
          type="button"
          disabled={draft === '' || taken}
          aria-pressed={armed !== null && armed === draft}
          onClick={() => {
            setPlacing(draft)
            onArm(draft)
          }}
          className={`${BUTTON} whitespace-nowrap`}
        >
          Place new point
        </button>
      </div>
      {taken && (
        <p className="text-xs text-amber-700 dark:text-amber-400">“{draft}” is already a point.</p>
      )}
      {unplaced.length > 0 && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Unplaced points show as ghosts where the template expects them. Drag a ghost, or arm its
          point and click the photo, to place it.
        </p>
      )}
      {[...names, ...unplaced.filter((point) => !names.includes(point))].map((point) => {
        const typed = project.typed[point]
        const isUnplaced = unplaced.includes(point)
        const at = fitted[point] ?? typed ?? ghosts[point]?.mm
        const provenance: Provenance = project.provenance[point] ?? {
          source: typed ? 'typed' : 'photo',
          uncertainty: typed ? 0 : DEFAULT_CLICK_UNCERTAINTY,
        }
        const description = fromTemplate.includes(point)
          ? template?.pointDescriptions[point]
          : undefined
        const type = (axis: 'x' | 'y', value: number | null) => {
          if (value === null) return onTyped(point, null)
          const other = axis === 'x' ? 'y' : 'x'
          const rest = typed?.[other] ?? (at ? tenth(at[other]) : 0)
          onTyped(point, axis === 'x' ? { x: value, y: rest } : { x: rest, y: value })
        }
        return (
          <fieldset
            key={point}
            className="rounded border border-slate-200 dark:border-slate-700 p-2"
          >
            <legend className="px-1 text-sm font-medium">
              {point}
              {fromTemplate.includes(point) &&
                (isUnplaced ? (
                  <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">unplaced</span>
                ) : (
                  <span className="ml-1 text-xs text-green-700 dark:text-green-400">placed</span>
                ))}
              {typed && (
                <span className="ml-1 text-xs text-violet-700 dark:text-violet-400">typed</span>
              )}
              {linkedLandmark(project, point) && (
                <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">
                  same as the {linkedLandmark(project, point)} landmark
                </span>
              )}
            </legend>
            {template && description && (
              <div className="mb-1 flex items-center gap-2">
                <LinkageDiagram template={template} highlight={point} />
                <p role="note" className="text-xs text-slate-600 dark:text-slate-400">
                  {description}
                </p>
              </div>
            )}
            <div className="grid grid-cols-[auto_1fr_auto_1fr] items-center gap-1 text-sm">
              <label htmlFor={`${point}-x`}>X</label>
              <OptionalNumberInput
                id={`${point}-x`}
                aria-label={`${point} X`}
                value={at ? tenth(at.x) : null}
                onChange={(v) => type('x', v)}
                step={0.1}
                className={FIELD}
              />
              <label htmlFor={`${point}-y`}>Y</label>
              <OptionalNumberInput
                id={`${point}-y`}
                aria-label={`${point} Y`}
                value={at ? tenth(at.y) : null}
                onChange={(v) => type('y', v)}
                step={0.1}
                className={FIELD}
              />
              {!isUnplaced && (
                <>
                  <select
                    aria-label={`${point} source`}
                    value={provenance.source}
                    onChange={(e) =>
                      onProvenance(point, {
                        ...provenance,
                        source: e.target.value as Provenance['source'],
                      })
                    }
                    className={`${FIELD} col-span-2`}
                  >
                    {SOURCES.map((source) => (
                      <option key={source} value={source}>
                        {source}
                      </option>
                    ))}
                  </select>
                  <label htmlFor={`${point}-uncertainty`} className="text-xs">
                    ± mm
                  </label>
                  <NumberInput
                    id={`${point}-uncertainty`}
                    aria-label={`${point} uncertainty`}
                    value={provenance.uncertainty}
                    onChange={(uncertainty) =>
                      uncertainty >= 0 && onProvenance(point, { ...provenance, uncertainty })
                    }
                    min={0}
                    step={0.5}
                    className={FIELD}
                  />
                </>
              )}
            </div>
            <div className="mt-1 flex gap-1">
              <button
                type="button"
                aria-pressed={armed === point}
                onClick={() => onArm(armed === point ? null : point)}
                className={BUTTON}
              >
                Place {point}
              </button>
              {typed && (
                <button type="button" onClick={() => onTyped(point, null)} className={BUTTON}>
                  Clear typed
                </button>
              )}
              {/* An unplaced ghost the linkage needs has nothing to remove. */}
              {!(isUnplaced && required.includes(point)) && (
                <button type="button" onClick={() => onRemove(point)} className={BUTTON}>
                  Remove {point}
                </button>
              )}
            </div>
          </fieldset>
        )
      })}
    </section>
  )
}
