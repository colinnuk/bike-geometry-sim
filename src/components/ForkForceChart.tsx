import { useMemo } from 'react'
import type { SagPoint, SpringSetup } from '../app/appState'
import Chart from './Chart'

interface Props {
  spring: SpringSetup
  /** Fork travel (mm). */
  forkTravel: number
  /** Current fork compression (mm). */
  frontTravel: number
  sag: SagPoint['front']
}

const mm = (value: number) => `${Math.round(value)} mm`

/** Plotted points along the travel: enough to draw an air spring's curve. */
const STEPS = 50

/** Fork force vs fork travel: 1:1, so the spring force is the wheel force. */
export default function ForkForceChart({ spring, forkTravel, frontTravel, sag }: Props) {
  const { force, load } = spring
  const series = useMemo(
    () =>
      force === null
        ? []
        : [
            {
              id: 'fork-force',
              label: 'Fork force',
              points: Array.from({ length: STEPS + 1 }, (_, i) => {
                const t = (i / STEPS) * forkTravel
                return { x: t, y: force(t) }
              }),
            },
          ],
    [force, forkTravel],
  )
  return (
    <Chart
      title="Fork force"
      xLabel="Fork travel (mm)"
      yLabel="Fork force (N)"
      series={series}
      marker={{ x: frontTravel, label: `Current travel: fork travel ${mm(frontTravel)}` }}
      guides={[
        { axis: 'y', value: load, label: `Wheel load ${Math.round(load)} N` },
        ...(sag
          ? [{ axis: 'x' as const, value: sag.travel, label: `Sag: fork travel ${mm(sag.travel)}` }]
          : []),
      ]}
    />
  )
}
