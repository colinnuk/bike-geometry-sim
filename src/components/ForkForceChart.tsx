import { useMemo } from 'react'
import type { SagPoint, SpringSetup } from '../app/appState'
import { LB_PER_IN, coilForce } from '../suspension/springs'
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

/** Fork force vs fork travel: 1:1, so the spring force is the wheel force. */
export default function ForkForceChart({ spring, forkTravel, frontTravel, sag }: Props) {
  const { rate, load } = spring
  const series = useMemo(
    () =>
      rate === null
        ? []
        : [
            {
              id: 'fork-force',
              label: 'Fork force',
              points: [0, forkTravel].map((t) => ({ x: t, y: coilForce(rate * LB_PER_IN, t) })),
            },
          ],
    [rate, forkTravel],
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
