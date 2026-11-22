import { useMemo } from 'react'
import type { Sweep } from '../suspension/kinematics'
import Chart, { type ChartSeries } from './Chart'

interface Props {
  sweep: Sweep
  /** Current shock stroke (mm from top-out). */
  rearStroke: number
  /** Current rear wheel travel (mm); null hides the leverage chart's marker. */
  rearWheelTravel: number | null
}

const mm = (value: number) => `${Math.round(value)} mm`

/** The full-suspension charts below the canvas, each with a current-travel marker. */
export default function ChartPanel({ sweep, rearStroke, rearWheelTravel }: Props) {
  // Only rebuilt when the linkage changes, not on every slider move.
  const [leverage, travel] = useMemo((): [ChartSeries[], ChartSeries[]] => {
    const { samples } = sweep
    return [
      [
        {
          id: 'leverage',
          label: 'Leverage ratio',
          points: samples.map((s) => ({ x: s.wheelTravel, y: s.leverageRatio })),
        },
      ],
      [
        {
          id: 'travel',
          label: 'Rear wheel travel',
          points: samples.map((s) => ({ x: s.stroke, y: s.wheelTravel })),
        },
      ],
    ]
  }, [sweep])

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
        marker={{ x: rearStroke, label: `Current travel: shock stroke ${mm(rearStroke)}` }}
      />
    </section>
  )
}
