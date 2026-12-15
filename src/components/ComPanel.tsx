import { COM_RANGE, COM_STACK_FACTOR, type Pedalling } from '../app/appState'
import type { FieldConfig } from '../editing/fields'
import InputControl from './InputControl'

interface Props {
  com: Pedalling['com']
  onOverride: (value: number | null) => void
}

const COM_HEIGHT: FieldConfig = { label: 'CoM height', ...COM_RANGE, step: 1, unit: 'mm' }

/** The CoM height the anti-squat and anti-rise curves use: derived, or overridden (session state). */
export default function ComPanel({ com, onOverride }: Props) {
  return (
    <section aria-labelledby="com-heading" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="com-heading" className="text-sm font-semibold">
          Centre of mass
        </h2>
        <button
          type="button"
          onClick={() => onOverride(null)}
          disabled={!com.overridden}
          className="rounded border border-slate-300 px-2 py-0.5 text-sm enabled:hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:enabled:hover:bg-slate-800"
        >
          Reset to derived
        </button>
      </div>
      <InputControl config={COM_HEIGHT} value={Math.round(com.height)} onChange={onOverride} />
      <div className="flex flex-col gap-1 text-sm text-slate-600 tabular-nums dark:text-slate-400">
        <p>Derived: {Math.round(com.derived)} mm</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Approximate: BB height at sag + {COM_STACK_FACTOR} × stack.
        </p>
      </div>
    </section>
  )
}
