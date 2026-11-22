import { useId } from 'react'
import {
  SHOCK_FIELDS,
  type LinkageError,
  type ShockField,
  type WorkingCopyAction,
} from '../editing/workingCopy'
import type { Suspension } from '../library/bikeSchema'
import InputControl from './InputControl'

interface Props {
  shock: Suspension['shock']
  /** Shown on the field that caused it. */
  error: LinkageError | null
  onChange: (action: Extract<WorkingCopyAction, { type: 'setShock' }>) => void
}

const FIELD_ORDER: ShockField[] = ['eyeToEye', 'stroke']

/** The shock's eye-to-eye and stroke (file-backed). */
export default function ShockPanel({ shock, error, onChange }: Props) {
  const id = useId()
  return (
    <section aria-labelledby={`${id}-heading`} className="flex flex-col gap-3">
      <h2 id={`${id}-heading`} className="text-sm font-semibold">
        Shock
      </h2>
      {FIELD_ORDER.map((field) => (
        <InputControl
          key={field}
          config={SHOCK_FIELDS[field]}
          value={shock[field]}
          onChange={(value) => onChange({ type: 'setShock', field, value })}
          error={
            error?.cause?.kind === 'shock' && error.cause.field === field
              ? error.message
              : undefined
          }
        />
      ))}
    </section>
  )
}
