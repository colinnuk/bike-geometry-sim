import { useMemo } from 'react'
import type { ChipOverlay } from '../editing/workingCopy'
import { CHIP_CAP, type Sweep, type SuspensionSample } from '../suspension/kinematics'
import Chart, { type ChartPoint, type ChartSeries } from './Chart'

interface Props {
  sweep: Sweep
  /**
   * Every chip combination, overlaid faint with the active one bold; empty
   * without chips; null above the chip cap, where only `sweep` is drawn.
   */
  overlays: readonly ChipOverlay[] | null
  /** Current shock stroke (mm from top-out). */
  rearStroke: number
  /** Current rear wheel travel (mm); null hides the leverage chart's marker. */
  rearWheelTravel: number | null
}

const mm = (value: number) => `${Math.round(value)} mm`

const CAPPED_NOTE =
  `Showing the current chip combination only: this bike has more than ${CHIP_CAP} ` +
  'chip combinations to overlay.'

/** One series per chip combination (faint, the active one bold), or just the active sweep. */
function seriesOf(
  id: string,
  label: string,
  sweep: Sweep,
  overlays: readonly ChipOverlay[] | null,
  point: (sample: SuspensionSample) => ChartPoint,
): ChartSeries[] {
  if (!overlays || overlays.length < 2) {
    return [{ id, label, points: sweep.samples.map(point) }]
  }
  return overlays.map((overlay, i) => ({
    id: `${id}-${i}`,
    label: overlay.active ? `${overlay.label} (active)` : overlay.label,
    points: overlay.sweep.samples.map(point),
    emphasis: overlay.active ? 'bold' : 'faint',
  }))
}

/** The full-suspension charts below the canvas, each with a current-travel marker. */
export default function ChartPanel({ sweep, overlays, rearStroke, rearWheelTravel }: Props) {
  // Only rebuilt when the linkage or the chips change, not on every slider move.
  const [leverage, travel] = useMemo(
    (): [ChartSeries[], ChartSeries[]] => [
      seriesOf('leverage', 'Leverage ratio', sweep, overlays, (s) => ({
        x: s.wheelTravel,
        y: s.leverageRatio,
      })),
      seriesOf('travel', 'Rear wheel travel', sweep, overlays, (s) => ({
        x: s.stroke,
        y: s.wheelTravel,
      })),
    ],
    [sweep, overlays],
  )
  const legend = leverage.length > 1
  const note = overlays === null ? CAPPED_NOTE : undefined

  return (
    <section
      aria-label="Suspension charts"
      className="grid grid-cols-1 gap-4 border-t border-slate-200 bg-white p-4 lg:grid-cols-2"
    >
      <Chart
        title="Leverage ratio"
        xLabel="Rear wheel travel (mm)"
        yLabel="Leverage ratio (wheel / shock)"
        series={leverage}
        legend={legend}
        note={note}
        marker={
          rearWheelTravel === null
            ? undefined
            : {
                x: rearWheelTravel,
                label: `Current travel: rear wheel travel ${mm(rearWheelTravel)}`,
              }
        }
      />
      <Chart
        title="Rear wheel travel vs shock stroke"
        xLabel="Shock stroke (mm)"
        yLabel="Rear wheel travel (mm)"
        series={travel}
        legend={legend}
        note={note}
        marker={{ x: rearStroke, label: `Current travel: shock stroke ${mm(rearStroke)}` }}
      />
    </section>
  )
}
