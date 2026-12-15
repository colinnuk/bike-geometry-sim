import { SAG_RANGE, type SagPoint } from '../app/appState'
import type { FieldConfig } from '../editing/fields'
import InputControl from './InputControl'

interface Props {
  sag: SagPoint
  rearSag: number
  onRearSag: (value: number) => void
  frontSag: number
  onFrontSag: (value: number) => void
  onGoToSag: () => void
}

const field = (label: string): FieldConfig => ({ label, ...SAG_RANGE, step: 1, unit: '%' })

const tenths = (value: number) => Number(value.toFixed(1))

/**
 * Sag targets, the "Sag" preset and the actual sag the springs give; only the
 * ends the bike has.
 */
export default function SagPanel({
  sag,
  rearSag,
  onRearSag,
  frontSag,
  onFrontSag,
  onGoToSag,
}: Props) {
  if (!sag.rear && !sag.front) return null
  return (
    <section aria-labelledby="sag-heading" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="sag-heading" className="text-sm font-semibold">
          Sag
        </h2>
        <button
          type="button"
          onClick={onGoToSag}
          className="w-16 rounded border border-slate-300 px-2 py-0.5 text-sm hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800"
        >
          Sag
        </button>
      </div>
      {sag.rear && <InputControl config={field('Rear sag')} value={rearSag} onChange={onRearSag} />}
      {sag.front && (
        <InputControl config={field('Front sag')} value={frontSag} onChange={onFrontSag} />
      )}
      <div className="flex flex-col gap-1 text-sm text-slate-600 tabular-nums dark:text-slate-400">
        {sag.rear && (
          <p>
            Rear sag at {tenths(sag.rear.percent)}%: {tenths(sag.rear.stroke)} mm stroke,{' '}
            {Math.round(sag.rear.wheelTravel)} mm wheel travel (
            {Math.round(sag.rear.wheelTravelPercent)}%)
          </p>
        )}
        {sag.front && (
          <p>
            Front sag at {tenths(sag.front.percent)}%: {tenths(sag.front.travel)} mm fork travel
          </p>
        )}
      </div>
    </section>
  )
}
