import {
  RATE_RANGE,
  REAR_BIAS_RANGE,
  RIDER_WEIGHT_RANGE,
  type SpringEnd,
  type SpringSetup,
} from '../app/appState'
import type { FieldConfig } from '../editing/fields'
import InputControl from './InputControl'

interface Props {
  springs: Record<SpringEnd, SpringSetup | null>
  /** Rider weight with kit (kg). */
  riderWeight: number
  onRiderWeight: (value: number) => void
  rearBias: number
  onRearBias: (value: number) => void
  onRateOverride: (end: SpringEnd, value: number | null) => void
}

const RIDER_WEIGHT: FieldConfig = {
  label: 'Rider weight',
  ...RIDER_WEIGHT_RANGE,
  step: 1,
  unit: 'kg',
}
const REAR_BIAS: FieldConfig = { label: 'Rear bias', ...REAR_BIAS_RANGE, step: 1, unit: '%' }

const ENDS = {
  rear: { name: 'Shock', travel: 'stroke' },
  front: { name: 'Fork', travel: 'fork travel' },
} as const

const tenths = (value: number) => Number(value.toFixed(1))

function SpringGroup({
  end,
  spring,
  onOverride,
}: {
  end: SpringEnd
  spring: SpringSetup
  onOverride: (value: number | null) => void
}) {
  const { name, travel } = ENDS[end]
  const { recommended, sag } = spring
  const full = spring.curve.at(-1)!.stroke
  const percent =
    sag.status === 'bottomsOut' ? 'bottoms out' : `${tenths((sag.stroke / full) * 100)}%`
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{name} spring</legend>
      <p className="text-xs text-slate-500">Coil</p>
      <p className="text-sm text-slate-600 tabular-nums">
        {recommended
          ? `Recommended: ${Math.round(recommended.exact)} lb/in (nearest standard ${recommended.standard} lb/in)`
          : 'Recommended: none at 0% sag'}
      </p>
      <InputControl
        config={{ label: `${name} spring rate`, ...RATE_RANGE[end], step: 1, unit: 'lb/in' }}
        value={Math.round(spring.rate ?? 0)}
        onChange={onOverride}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-slate-600 tabular-nums">
          Actual sag: {percent}, {tenths(sag.stroke)} mm {travel}
        </p>
        <button
          type="button"
          aria-label={`Use recommended ${name.toLowerCase()} rate`}
          onClick={() => onOverride(null)}
          disabled={!spring.overridden}
          className="rounded border border-slate-300 px-2 py-0.5 text-sm enabled:hover:bg-slate-100 disabled:opacity-50"
        >
          Use recommended
        </button>
      </div>
    </fieldset>
  )
}

/**
 * Rider setup and each end's coil spring: the recommended rate, an override
 * (per-bike session state) and the actual sag it gives.
 */
export default function SpringsPanel({
  springs,
  riderWeight,
  onRiderWeight,
  rearBias,
  onRearBias,
  onRateOverride,
}: Props) {
  if (!springs.rear && !springs.front) return null
  return (
    <section aria-labelledby="springs-heading" className="flex flex-col gap-3">
      <h2 id="springs-heading" className="text-sm font-semibold">
        Springs
      </h2>
      <InputControl config={RIDER_WEIGHT} value={riderWeight} onChange={onRiderWeight} />
      <InputControl config={REAR_BIAS} value={rearBias} onChange={onRearBias} />
      {(['rear', 'front'] as const).map((end) => {
        const spring = springs[end]
        return (
          spring && (
            <SpringGroup
              key={end}
              end={end}
              spring={spring}
              onOverride={(value) => onRateOverride(end, value)}
            />
          )
        )
      })}
    </section>
  )
}
