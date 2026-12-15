import type { Dispatch } from 'react'
import { FIELDS, getField, type NumericField } from '../editing/fields'
import type { WorkingCopyAction } from '../editing/workingCopy'
import type { Geometry, InputField, Rim, SolveError } from '../geometry/solve'
import InputControl from './InputControl'

const RIMS: { value: Rim; label: string }[] = [
  { value: '29', label: '29" / 700c' },
  { value: '27.5', label: '27.5"' },
  { value: '26', label: '26"' },
]

const GROUPS: { title: string; fields: NumericField[] }[] = [
  {
    title: 'Frame',
    fields: [
      'stack',
      'reach',
      'headAngle',
      'seatAngle',
      'headTubeLength',
      'seatTubeLength',
      'chainstayLength',
      'bbDrop',
    ],
  },
  { title: 'Fork', fields: ['axleToCrown', 'offset'] },
]

/** Defined by a rear linkage's pivots, so not edited directly on a suspension bike. */
const LINKAGE_FIELDS: NumericField[] = ['chainstayLength', 'bbDrop']

interface Props {
  geometry: Geometry
  error: SolveError | null
  dispatch: Dispatch<WorkingCopyAction>
  /** Hides the inputs the linkage defines. */
  hasLinkage?: boolean
}

export default function GeometryControls({ geometry, error, dispatch, hasLinkage }: Props) {
  const errorFor = (field: InputField) => (error?.field === field ? error.message : undefined)

  const control = (field: NumericField) => (
    <InputControl
      key={field}
      config={FIELDS[field]}
      value={getField(geometry, field)}
      onChange={(value) => dispatch({ type: 'setField', field, value })}
      error={errorFor(field)}
    />
  )

  const wheel = (side: 'front' | 'rear') => {
    const title = side === 'front' ? 'Front' : 'Rear'
    const rimError = errorFor(`${side}Rim`)
    return (
      <fieldset key={side} className="flex flex-col gap-3">
        <legend className="mb-1 text-sm font-semibold">{title} wheel</legend>
        <div className="flex items-center justify-between gap-2 text-sm text-slate-700 dark:text-slate-300">
          <label htmlFor={`${side}-rim`}>{title} rim</label>
          <select
            id={`${side}-rim`}
            value={geometry.wheels[side].rim}
            onChange={(e) => dispatch({ type: 'setRim', wheel: side, rim: e.target.value as Rim })}
            aria-invalid={rimError ? true : undefined}
            className="rounded border border-slate-300 px-1 py-0.5 dark:border-slate-600"
          >
            {RIMS.map((rim) => (
              <option key={rim.value} value={rim.value}>
                {rim.label}
              </option>
            ))}
          </select>
        </div>
        {rimError && (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {rimError}
          </p>
        )}
        {control(`${side}TyreWidth`)}
      </fieldset>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      {GROUPS.map((group) => (
        <fieldset key={group.title} className="flex flex-col gap-3">
          <legend className="mb-1 text-sm font-semibold">{group.title}</legend>
          {group.fields
            .filter((field) => !(hasLinkage && LINKAGE_FIELDS.includes(field)))
            .map(control)}
        </fieldset>
      ))}
      {wheel('front')}
      {wheel('rear')}
    </div>
  )
}
