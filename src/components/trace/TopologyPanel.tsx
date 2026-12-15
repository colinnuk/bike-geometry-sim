import { useState } from 'react'
import { FRAME_BODY } from '../../library/bikeSchema'
import type { TraceLinkage } from '../../tracing/session'
import { TEMPLATES } from '../../tracing/templates'
import type { Topology } from '../../tracing/traceSchema'
import NumberInput from '../NumberInput'
import { BUTTON, FIELD } from './format'

interface Props {
  topology: Topology | undefined
  /** Every traced point, for the bodies and selects. */
  names: readonly string[]
  linkage: TraceLinkage | null
  onTemplate: (id: string) => void
  onChange: (topology: Topology) => void
}

/** A select of the given options, plus the current value when it isn't one of them. */
function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: readonly string[]
  onChange: (value: string) => void
}) {
  const all = options.includes(value) ? options : [value, ...options]
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={FIELD}
    >
      {all.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
  )
}

/** The linkage: start from a template, then edit its bodies, shock, axle and drivetrain mounts. */
export default function TopologyPanel({ topology, names, linkage, onTemplate, onChange }: Props) {
  const [template, setTemplate] = useState(TEMPLATES[0]!.id)
  const [newBody, setNewBody] = useState('')

  const bodyIds = topology?.bodies.map((b) => b.id) ?? []
  const draft = newBody.trim()

  return (
    <section aria-labelledby="trace-topology" className="flex flex-col gap-2">
      <h3 id="trace-topology" className="font-medium">
        Topology
      </h3>
      <div className="flex gap-1">
        <select
          aria-label="Template"
          value={template}
          onChange={(e) => setTemplate(e.target.value)}
          className={FIELD}
        >
          {TEMPLATES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => onTemplate(template)}
          className={`${BUTTON} whitespace-nowrap`}
        >
          Use template
        </button>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        {TEMPLATES.find((t) => t.id === template)?.description} Its points show as ghosts on the
        photo, lined up on the rear axle: click one to place it, or drag it into place.
      </p>
      {!topology && (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Pick a template, or open a library bike.
        </p>
      )}

      {topology && linkage && (
        <>
          <p className="text-sm tabular-nums">
            Mobility {linkage.mobility.dof} (3 × {linkage.mobility.moving} moving − 2 ×{' '}
            {linkage.mobility.pivots} pivots)
            {linkage.mobility.dof !== 1 && (
              <span className="text-red-700 dark:text-red-400"> — expected 1</span>
            )}
          </p>
          {linkage.problems.length > 0 && (
            <ul role="alert" aria-label="Linkage problems" className="list-disc pl-5 text-sm">
              {linkage.problems.map((problem) => (
                <li key={problem} className="text-amber-800 dark:text-amber-300">
                  {problem}
                </li>
              ))}
            </ul>
          )}

          {topology.bodies.map((body) => (
            <fieldset
              key={body.id}
              className="rounded border border-slate-200 dark:border-slate-700 p-2"
            >
              <legend className="px-1 text-sm font-medium">{body.id}</legend>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-sm">
                {names.map((point) => (
                  <label key={point} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      aria-label={`${body.id} has ${point}`}
                      checked={body.points.includes(point)}
                      onChange={(e) =>
                        onChange({
                          ...topology,
                          bodies: topology.bodies.map((b) =>
                            b.id !== body.id
                              ? b
                              : {
                                  ...b,
                                  points: e.target.checked
                                    ? [...b.points, point]
                                    : b.points.filter((p) => p !== point),
                                },
                          ),
                        })
                      }
                    />
                    {point}
                  </label>
                ))}
              </div>
              {body.id !== FRAME_BODY && (
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...topology,
                      bodies: topology.bodies.filter((b) => b.id !== body.id),
                    })
                  }
                  className={`${BUTTON} mt-1`}
                >
                  Remove {body.id}
                </button>
              )}
            </fieldset>
          ))}
          <div className="flex gap-1">
            <input
              type="text"
              aria-label="New body"
              placeholder="e.g. rocker"
              value={newBody}
              onChange={(e) => setNewBody(e.target.value)}
              className={FIELD}
            />
            <button
              type="button"
              disabled={draft === '' || bodyIds.includes(draft)}
              onClick={() => {
                onChange({ ...topology, bodies: [...topology.bodies, { id: draft, points: [] }] })
                setNewBody('')
              }}
              className={`${BUTTON} whitespace-nowrap`}
            >
              Add body
            </button>
          </div>

          <fieldset className="rounded border border-slate-200 dark:border-slate-700 p-2">
            <legend className="px-1 text-sm font-medium">Shock and rear axle</legend>
            <div className="grid grid-cols-[auto_1fr] items-center gap-1 text-sm">
              <span>Body eye</span>
              <Choice
                label="Shock body eye"
                value={topology.shock.bodyEye}
                options={names}
                onChange={(bodyEye) =>
                  onChange({ ...topology, shock: { ...topology.shock, bodyEye } })
                }
              />
              <span>Shaft eye</span>
              <Choice
                label="Shock shaft eye"
                value={topology.shock.shaftEye}
                options={names}
                onChange={(shaftEye) =>
                  onChange({ ...topology, shock: { ...topology.shock, shaftEye } })
                }
              />
              <label htmlFor="trace-eye-to-eye">Eye to eye</label>
              <NumberInput
                id="trace-eye-to-eye"
                aria-label="Eye to eye"
                value={topology.shock.eyeToEye}
                min={1}
                onChange={(eyeToEye) =>
                  eyeToEye > 0 && onChange({ ...topology, shock: { ...topology.shock, eyeToEye } })
                }
                className={FIELD}
              />
              <label htmlFor="trace-stroke">Stroke</label>
              <NumberInput
                id="trace-stroke"
                aria-label="Stroke"
                value={topology.shock.stroke}
                min={1}
                onChange={(stroke) =>
                  stroke > 0 && onChange({ ...topology, shock: { ...topology.shock, stroke } })
                }
                className={FIELD}
              />
              <span>Rear axle</span>
              <Choice
                label="Rear axle point"
                value={topology.rearAxle}
                options={names}
                onChange={(rearAxle) => onChange({ ...topology, rearAxle })}
              />
              <span>Caliper on</span>
              <Choice
                label="Caliper body"
                value={topology.caliperBody}
                options={bodyIds}
                onChange={(caliperBody) => onChange({ ...topology, caliperBody })}
              />
            </div>
          </fieldset>

          <fieldset className="rounded border border-slate-200 dark:border-slate-700 p-2">
            <legend className="px-1 text-sm font-medium">
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={topology.idler !== undefined}
                  onChange={(e) =>
                    onChange(
                      e.target.checked
                        ? {
                            ...topology,
                            idler: { point: names[0] ?? '', body: FRAME_BODY, teeth: 16 },
                          }
                        : withoutKey(topology, 'idler'),
                    )
                  }
                />
                Idler
              </label>
            </legend>
            {topology.idler && (
              <div className="grid grid-cols-[auto_1fr] items-center gap-1 text-sm">
                <span>Point</span>
                <Choice
                  label="Idler point"
                  value={topology.idler.point}
                  options={names}
                  onChange={(point) =>
                    onChange({ ...topology, idler: { ...topology.idler!, point } })
                  }
                />
                <span>On</span>
                <Choice
                  label="Idler body"
                  value={topology.idler.body}
                  options={bodyIds}
                  onChange={(body) =>
                    onChange({ ...topology, idler: { ...topology.idler!, body } })
                  }
                />
                <label htmlFor="trace-idler-teeth">Teeth</label>
                <NumberInput
                  id="trace-idler-teeth"
                  aria-label="Idler teeth"
                  value={topology.idler.teeth}
                  min={1}
                  step={1}
                  onChange={(teeth) =>
                    Number.isInteger(teeth) &&
                    teeth > 0 &&
                    onChange({ ...topology, idler: { ...topology.idler!, teeth } })
                  }
                  className={FIELD}
                />
              </div>
            )}
          </fieldset>

          <fieldset className="rounded border border-slate-200 dark:border-slate-700 p-2">
            <legend className="px-1 text-sm font-medium">
              <label className="flex items-center gap-1">
                <input
                  type="checkbox"
                  checked={topology.jackshaft !== undefined}
                  onChange={(e) =>
                    onChange(
                      e.target.checked
                        ? {
                            ...topology,
                            jackshaft: {
                              point: names[0] ?? '',
                              body: FRAME_BODY,
                              inputTeeth: 20,
                              outputTeeth: 16,
                            },
                          }
                        : withoutKey(topology, 'jackshaft'),
                    )
                  }
                />
                Jackshaft
              </label>
            </legend>
            {topology.jackshaft && (
              <div className="grid grid-cols-[auto_1fr] items-center gap-1 text-sm">
                <span>Point</span>
                <Choice
                  label="Jackshaft point"
                  value={topology.jackshaft.point}
                  options={names}
                  onChange={(point) =>
                    onChange({ ...topology, jackshaft: { ...topology.jackshaft!, point } })
                  }
                />
                <span>On</span>
                <Choice
                  label="Jackshaft body"
                  value={topology.jackshaft.body}
                  options={bodyIds}
                  onChange={(body) =>
                    onChange({ ...topology, jackshaft: { ...topology.jackshaft!, body } })
                  }
                />
                {(['inputTeeth', 'outputTeeth'] as const).map((key) => (
                  <TeethField
                    key={key}
                    label={key === 'inputTeeth' ? 'Input teeth' : 'Output teeth'}
                    value={topology.jackshaft![key]}
                    onChange={(teeth) =>
                      onChange({ ...topology, jackshaft: { ...topology.jackshaft!, [key]: teeth } })
                    }
                  />
                ))}
              </div>
            )}
          </fieldset>

          {topology.chips && topology.chips.length > 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Flip chips kept as opened: {topology.chips.map((c) => c.label).join(', ')}.
            </p>
          )}
        </>
      )}
    </section>
  )
}

function TeethField({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (teeth: number) => void
}) {
  return (
    <>
      <span>{label}</span>
      <NumberInput
        aria-label={`Jackshaft ${label.toLowerCase()}`}
        value={value}
        min={1}
        step={1}
        onChange={(teeth) => Number.isInteger(teeth) && teeth > 0 && onChange(teeth)}
        className={FIELD}
      />
    </>
  )
}

function withoutKey<T extends object>(record: T, key: keyof T): T {
  const copy = { ...record }
  delete copy[key]
  return copy
}
