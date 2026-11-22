import type { Point } from '../../geometry/solve'
import type { CalibrationResult } from '../../tracing/fit'
import {
  CALIBRATION_LANDMARKS,
  DIMENSION_ENDS,
  type CalibrationLandmark,
  type Dimension,
  type TraceProject,
} from '../../tracing/traceSchema'
import OptionalNumberInput from '../OptionalNumberInput'
import { BUTTON, FIELD, mm, signedMm } from './format'

const DIMENSION_LABELS: Record<Dimension, string> = {
  wheelbase: 'Wheelbase',
  chainstay: 'Chainstay',
  eyeToEye: 'Eye to eye',
  wheelDiameter: 'Wheel diameter',
}

interface Props {
  calibration: TraceProject['calibration']
  /** Where each landmark sits on the bike, mm; the rest only enter through dimensions. */
  targets: Partial<Record<CalibrationLandmark, Point>>
  result: CalibrationResult | null
  armed: CalibrationLandmark | null
  onArm: (landmark: CalibrationLandmark | null) => void
  onRemove: (landmark: CalibrationLandmark) => void
  onDimension: (dimension: Dimension, length: number | null) => void
}

/** Landmarks to click and known dimensions, and how well the photo fits them. */
export default function CalibrationPanel({
  calibration,
  targets,
  result,
  armed,
  onArm,
  onRemove,
  onDimension,
}: Props) {
  const fit = result?.ok ? result.fit : null
  const landmarkResidual = (name: string) => fit?.landmarks.find((l) => l.name === name)?.residual
  const dimensionResidual = (name: string) => fit?.distances.find((d) => d.name === name)?.residual

  return (
    <section aria-labelledby="trace-calibration" className="flex flex-col gap-2">
      <h3 id="trace-calibration" className="font-medium">
        Calibration
      </h3>
      <p className="text-xs text-slate-500">
        Click landmarks on the photo, and enter lengths you know. Shock eyes and tyre edges count
        through their dimensions only.
      </p>
      <table className="text-sm">
        <tbody>
          {CALIBRATION_LANDMARKS.map((name) => {
            const placed = Object.hasOwn(calibration.landmarks, name)
            const residual = landmarkResidual(name)
            return (
              <tr key={name}>
                <th scope="row" className="pr-2 text-left font-normal">
                  {name}
                  {!targets[name] && <span className="text-xs text-slate-400"> (dimension)</span>}
                </th>
                <td className="whitespace-nowrap">
                  <button
                    type="button"
                    aria-pressed={armed === name}
                    onClick={() => onArm(armed === name ? null : name)}
                    className={BUTTON}
                  >
                    Place {name}
                  </button>
                  {placed && (
                    <button
                      type="button"
                      aria-label={`Clear ${name}`}
                      onClick={() => onRemove(name)}
                      className="ml-1 px-1 text-slate-500 hover:text-red-600"
                    >
                      ×
                    </button>
                  )}
                </td>
                <td className="pl-2 text-right tabular-nums">
                  {residual !== undefined ? mm(residual) : placed ? '✓' : '—'}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <table className="text-sm">
        <tbody>
          {(Object.keys(DIMENSION_ENDS) as Dimension[]).map((dimension) => {
            const residual = dimensionResidual(dimension)
            const [a, b] = DIMENSION_ENDS[dimension]
            return (
              <tr key={dimension}>
                <th scope="row" className="pr-2 text-left font-normal" title={`${a} to ${b}`}>
                  {DIMENSION_LABELS[dimension]}
                </th>
                <td className="w-24">
                  <OptionalNumberInput
                    aria-label={DIMENSION_LABELS[dimension]}
                    value={calibration.dimensions[dimension] ?? null}
                    onChange={(length) => onDimension(dimension, length)}
                    min={0}
                    step={0.1}
                    className={FIELD}
                  />
                </td>
                <td className="pl-2 text-right tabular-nums">
                  {residual !== undefined ? signedMm(residual) : ''}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {result &&
        (result.ok ? (
          <dl className="grid grid-cols-2 gap-x-2 text-sm tabular-nums">
            <dt>Scale</dt>
            <dd>{result.fit.transform.scale.toFixed(3)} mm/px</dd>
            <dt>Level</dt>
            <dd>{((result.fit.transform.rotation * 180) / Math.PI).toFixed(2)}°</dd>
            <dt>Fit</dt>
            <dd>RMS {mm(result.fit.rms)}</dd>
          </dl>
        ) : (
          <p className="text-sm text-amber-700">{result.error}</p>
        ))}
    </section>
  )
}
