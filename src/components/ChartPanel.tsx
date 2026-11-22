import { useMemo } from 'react'
import type { Pedalling, SagPoint, SpringSetup } from '../app/appState'
import type { ChipOverlay } from '../editing/workingCopy'
import type { Suspension } from '../library/bikeSchema'
import {
  CHIP_CAP,
  antiRise,
  antiSquat,
  chainGrowth,
  type ChainSample,
  type GroundStance,
  type Sweep,
  type SuspensionSample,
} from '../suspension/kinematics'
import { LB_PER_IN, coilForce } from '../suspension/springs'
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
  /** Current rear wheel travel (mm); null hides the wheel-travel charts' markers. */
  rearWheelTravel: number | null
  /** The active linkage, for its drivetrain and idler. */
  linkage: Suspension
  /** The cogs (teeth) the per-cog charts plot, ascending. */
  cogs: readonly number[]
  /** The CoM height and the sag stance for anti-squat and anti-rise; null draws gaps. */
  pedalling: Pedalling | null
  /** The shock's spring, for the rear wheel force chart; null hides it. */
  spring: SpringSetup | null
  /** The rear sag point, for the force chart's sag marker. */
  sag: SagPoint['rear']
}

const mm = (value: number) => `${Math.round(value)} mm`

const CAPPED_NOTE =
  `Showing the current chip combination only: this bike has more than ${CHIP_CAP} ` +
  'chip combinations to overlay.'

/** Tells the per-cog curves apart; cycles when more cogs are plotted. */
const COG_COLOURS = ['#2563eb', '#ea580c', '#16a34a', '#9333ea', '#db2777', '#0891b2', '#ca8a04']

/** One series per chip combination (faint, the active one bold), or just the active sweep. */
function seriesOf(
  id: string,
  label: string,
  sweep: Sweep,
  overlays: readonly ChipOverlay[] | null,
  points: (sweep: Sweep) => ChartPoint[],
): ChartSeries[] {
  if (!overlays || overlays.length < 2) {
    return [{ id, label, points: points(sweep) }]
  }
  return overlays.map((overlay, i) => ({
    id: `${id}-${i}`,
    label: overlay.active ? `${overlay.label} (active)` : overlay.label,
    points: points(overlay.sweep),
    emphasis: overlay.active ? 'bold' : 'faint',
  }))
}

const samplePoints =
  (point: (sample: SuspensionSample) => ChartPoint) =>
  (sweep: Sweep): ChartPoint[] =>
    sweep.samples.map(point)

/**
 * A per-cog chart's series: the chip overlay when exactly one cog is plotted,
 * otherwise one curve per cog for the active combination.
 */
function cogSeriesOf(
  id: string,
  sweep: Sweep,
  overlays: readonly ChipOverlay[] | null,
  cogs: readonly number[],
  points: (sweep: Sweep, cog: number) => ChartPoint[],
): ChartSeries[] {
  if (cogs.length === 1) {
    const [cog] = cogs as [number]
    return seriesOf(id, `${cog}T`, sweep, overlays, (swept) => points(swept, cog))
  }
  return cogs.map((cog, i) => ({
    id: `${id}-${cog}`,
    label: `${cog}T`,
    points: points(sweep, cog),
    colour: COG_COLOURS[i % COG_COLOURS.length],
  }))
}

/** The linkage charts below the canvas, each with a current-travel marker. */
export default function ChartPanel({
  sweep,
  overlays,
  rearStroke,
  rearWheelTravel,
  linkage,
  cogs,
  pedalling,
  spring,
  sag,
}: Props) {
  // Only rebuilt when the linkage or the chips change, not on every slider move.
  const [leverage, travel] = useMemo(
    (): [ChartSeries[], ChartSeries[]] => [
      seriesOf(
        'leverage',
        'Leverage ratio',
        sweep,
        overlays,
        samplePoints((s) => ({ x: s.wheelTravel, y: s.leverageRatio })),
      ),
      seriesOf(
        'travel',
        'Rear wheel travel',
        sweep,
        overlays,
        samplePoints((s) => ({ x: s.stroke, y: s.wheelTravel })),
      ),
    ],
    [sweep, overlays],
  )
  const [growth, kickback] = useMemo((): [ChartSeries[], ChartSeries[]] => {
    // Both charts read the same chain run, so each (sweep, cog) is computed once.
    const cache = new Map<Sweep, Map<number, ChainSample[]>>()
    const growthOf = (swept: Sweep, cog: number) => {
      const byCog = cache.get(swept) ?? new Map<number, ChainSample[]>()
      cache.set(swept, byCog)
      if (!byCog.has(cog)) byCog.set(cog, chainGrowth(linkage, swept, cog))
      return byCog.get(cog)!
    }
    const points = (y: (sample: ChainSample) => number) => (swept: Sweep, cog: number) =>
      growthOf(swept, cog).map((g) => ({ x: g.wheelTravel, y: y(g) }))
    return [
      cogSeriesOf(
        'growth',
        sweep,
        overlays,
        cogs,
        points((g) => g.growth),
      ),
      cogSeriesOf(
        'kickback',
        sweep,
        overlays,
        cogs,
        points((g) => g.kickback),
      ),
    ]
  }, [sweep, overlays, linkage, cogs])
  const [antiSquatSeries, antiRiseSeries] = useMemo((): [ChartSeries[], ChartSeries[]] => {
    // Each sample's stance (fork at sag) is solved once and shared by both charts.
    const stances = new Map<Sweep, (GroundStance | null)[]>()
    const stancesOf = (swept: Sweep) => {
      if (!stances.has(swept)) {
        stances.set(
          swept,
          swept.samples.map((s) => pedalling?.stanceAt(s.rearAxle) ?? null),
        )
      }
      return stances.get(swept)!
    }
    const com = pedalling?.com.height ?? 0
    const valueOf = (
      stance: GroundStance | null,
      value: (stance: GroundStance) => number | null,
    ) => (stance ? value(stance) : null)
    return [
      cogSeriesOf('anti-squat', sweep, overlays, cogs, (swept, cog) =>
        swept.samples.map((s, i) => ({
          x: s.wheelTravel,
          y: valueOf(stancesOf(swept)[i]!, (st) => antiSquat(linkage, s, cog, st, com)),
        })),
      ),
      seriesOf('anti-rise', 'Anti-rise', sweep, overlays, (swept) =>
        swept.samples.map((s, i) => ({
          x: s.wheelTravel,
          y: valueOf(stancesOf(swept)[i]!, (st) => antiRise(s, st, com)),
        })),
      ),
    ]
  }, [sweep, overlays, linkage, cogs, pedalling])
  const rate = spring?.rate ?? null
  const force = useMemo(
    () =>
      rate === null
        ? null
        : seriesOf(
            'rear-force',
            'Rear wheel force',
            sweep,
            overlays,
            samplePoints((s) => ({
              x: s.wheelTravel,
              y: coilForce(rate * LB_PER_IN, s.stroke) / s.leverageRatio,
            })),
          ),
    [sweep, overlays, rate],
  )
  const note = overlays === null ? CAPPED_NOTE : undefined
  const comNote =
    pedalling &&
    `CoM height ${mm(pedalling.com.height)} (${pedalling.com.overridden ? 'overridden' : 'derived'}), ` +
      'fork at sag.'
  const pedallingNote = [note, comNote].filter(Boolean).join(' ') || undefined
  const travelMarker =
    rearWheelTravel === null
      ? undefined
      : {
          x: rearWheelTravel,
          label: `Current travel: rear wheel travel ${mm(rearWheelTravel)}`,
        }

  return (
    <>
      <Chart
        title="Leverage ratio"
        xLabel="Rear wheel travel (mm)"
        yLabel="Leverage ratio (wheel / shock)"
        series={leverage}
        legend={leverage.length > 1}
        note={note}
        marker={travelMarker}
      />
      <Chart
        title="Rear wheel travel vs shock stroke"
        xLabel="Shock stroke (mm)"
        yLabel="Rear wheel travel (mm)"
        series={travel}
        legend={travel.length > 1}
        note={note}
        marker={{ x: rearStroke, label: `Current travel: shock stroke ${mm(rearStroke)}` }}
      />
      <Chart
        title="Chain growth"
        xLabel="Rear wheel travel (mm)"
        yLabel="Chain growth (mm)"
        series={growth}
        legend={growth.length > 1}
        note={note}
        marker={travelMarker}
      />
      <Chart
        title="Pedal kickback"
        xLabel="Rear wheel travel (mm)"
        yLabel="Pedal kickback (°)"
        series={kickback}
        legend={kickback.length > 1}
        note={note}
        marker={travelMarker}
      />
      <Chart
        title="Anti-squat"
        xLabel="Rear wheel travel (mm)"
        yLabel="Anti-squat (%)"
        series={antiSquatSeries}
        legend={antiSquatSeries.length > 1}
        note={pedallingNote}
        marker={travelMarker}
      />
      <Chart
        title="Anti-rise"
        xLabel="Rear wheel travel (mm)"
        yLabel="Anti-rise (%)"
        series={antiRiseSeries}
        legend={antiRiseSeries.length > 1}
        note={pedallingNote}
        marker={travelMarker}
      />
      {force && spring && (
        <Chart
          title="Rear wheel force"
          xLabel="Rear wheel travel (mm)"
          yLabel="Rear wheel force (N)"
          series={force}
          legend={force.length > 1}
          note={note}
          marker={travelMarker}
          guides={[
            { axis: 'y', value: spring.load, label: `Wheel load ${Math.round(spring.load)} N` },
            ...(sag
              ? [
                  {
                    axis: 'x' as const,
                    value: sag.wheelTravel,
                    label: `Sag: rear wheel travel ${mm(sag.wheelTravel)}`,
                  },
                ]
              : []),
          ]}
        />
      )}
    </>
  )
}
