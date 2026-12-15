import { useId } from 'react'
import {
  PRESSURE_RANGE,
  RATE_RANGE,
  REAR_BIAS_RANGE,
  RIDER_WEIGHT_RANGE,
  type SpringEnd,
  type SpringSetup,
} from '../app/appState'
import type { FieldConfig } from '../editing/fields'
import type { SpringSpec } from '../suspension/springs'
import InputControl from './InputControl'

interface Props {
  springs: Record<SpringEnd, SpringSetup | null>
  /** Rider weight with kit (kg). */
  riderWeight: number
  onRiderWeight: (value: number) => void
  rearBias: number
  onRearBias: (value: number) => void
  onRateOverride: (end: SpringEnd, value: number | null) => void
  onSpringType: (end: SpringEnd, type: SpringSpec['type']) => void
  onSpacers: (end: SpringEnd, value: number) => void
  onPressureOverride: (end: SpringEnd, value: number | null) => void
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
  onRateOverride,
  onSpringType,
  onSpacers,
  onPressureOverride,
}: {
  end: SpringEnd
  spring: SpringSetup
  onRateOverride: (value: number | null) => void
  onSpringType: (type: SpringSpec['type']) => void
  onSpacers: (value: number) => void
  onPressureOverride: (value: number | null) => void
}) {
  const id = useId()
  const { name, travel } = ENDS[end]
  const { sag } = spring
  const full = spring.curve.at(-1)!.stroke
  const percent =
    sag.status === 'bottomsOut' ? 'bottoms out' : `${tenths((sag.stroke / full) * 100)}%`
  const air = spring.type === 'air'
  const quantity = air ? 'pressure' : 'rate'
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">{name} spring</legend>
      <div className="flex items-center justify-between gap-2 text-sm text-slate-700 dark:text-slate-300">
        <label htmlFor={`${id}-type`}>{name} spring type</label>
        <select
          id={`${id}-type`}
          value={spring.type}
          onChange={(e) => onSpringType(e.target.value as SpringSpec['type'])}
          className="w-24 rounded border border-slate-300 px-1 py-0.5 dark:border-slate-600"
        >
          <option value="coil">Coil</option>
          <option value="air">Air</option>
        </select>
      </div>
      {spring.type === 'air' ? (
        <>
          <InputControl
            config={{
              label: `${name} spacers`,
              min: 0,
              max: spring.spring.maxSpacers,
              step: 1,
              unit: '',
            }}
            value={spring.spring.spacers}
            onChange={onSpacers}
          />
          <p className="text-sm text-slate-600 tabular-nums dark:text-slate-400">
            {spring.recommended === null
              ? 'Recommended: none for this sag target'
              : `Recommended: ${Math.round(spring.recommended)} psi (approximate)`}
          </p>
          <InputControl
            config={{ label: `${name} air pressure`, ...PRESSURE_RANGE[end], step: 1, unit: 'psi' }}
            value={Math.round(spring.pressure ?? 0)}
            onChange={onPressureOverride}
          />
        </>
      ) : (
        <>
          <p className="text-sm text-slate-600 tabular-nums dark:text-slate-400">
            {spring.recommended
              ? `Recommended: ${Math.round(spring.recommended.exact)} lb/in (nearest standard ${spring.recommended.standard} lb/in)`
              : 'Recommended: none at 0% sag'}
          </p>
          <InputControl
            config={{ label: `${name} spring rate`, ...RATE_RANGE[end], step: 1, unit: 'lb/in' }}
            value={Math.round(spring.rate ?? 0)}
            onChange={onRateOverride}
          />
        </>
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-slate-600 tabular-nums dark:text-slate-400">
          Actual sag: {percent}, {tenths(sag.stroke)} mm {travel}
        </p>
        <button
          type="button"
          aria-label={`Use recommended ${name.toLowerCase()} ${quantity}`}
          onClick={() => (air ? onPressureOverride(null) : onRateOverride(null))}
          disabled={!spring.overridden}
          className="rounded border border-slate-300 px-2 py-0.5 text-sm enabled:hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:enabled:hover:bg-slate-800"
        >
          Use recommended
        </button>
      </div>
    </fieldset>
  )
}

/**
 * Rider setup and each end's spring: coil or air (file-backed), the
 * recommended rate or pressure, an override (per-bike session state) and the
 * actual sag it gives.
 */
export default function SpringsPanel({
  springs,
  riderWeight,
  onRiderWeight,
  rearBias,
  onRearBias,
  onRateOverride,
  onSpringType,
  onSpacers,
  onPressureOverride,
}: Props) {
  if (!springs.rear && !springs.front) return null
  return (
    <section aria-labelledby="springs-heading" className="flex flex-col gap-3">
      <h2 id="springs-heading" className="text-sm font-semibold">
        Springs
      </h2>
      <InputControl config={RIDER_WEIGHT} value={riderWeight} onChange={onRiderWeight} />
      {/* Reversed so more rear bias is to the left, where the bike's rear is drawn. */}
      <InputControl config={REAR_BIAS} value={rearBias} onChange={onRearBias} reversed />
      {(['rear', 'front'] as const).map((end) => {
        const spring = springs[end]
        return (
          spring && (
            <SpringGroup
              key={end}
              end={end}
              spring={spring}
              onRateOverride={(value) => onRateOverride(end, value)}
              onSpringType={(type) => onSpringType(end, type)}
              onSpacers={(value) => onSpacers(end, value)}
              onPressureOverride={(value) => onPressureOverride(end, value)}
            />
          )
        )
      })}
    </section>
  )
}
