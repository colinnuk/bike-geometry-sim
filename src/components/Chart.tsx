import { useId } from 'react'

/** A value the curve can't define (e.g. parallel lines) is null and drawn as a gap. */
export interface ChartPoint {
  x: number
  y: number | null
}

export interface ChartSeries {
  id: string
  /** Shown in the legend. */
  label: string
  points: readonly ChartPoint[]
  /** Bold for the active curve, faint for overlays. Defaults to bold. */
  emphasis?: 'bold' | 'faint'
  /** Stroke colour, to tell series apart (e.g. one per cog). Defaults to blue. */
  colour?: string
}

export interface ChartMarker {
  x: number
  /** Accessible name, e.g. "Current travel 42 mm". */
  label: string
}

/** A reference line across the plot: a vertical one at x, or a horizontal one at y. */
export interface ChartGuide {
  axis: 'x' | 'y'
  value: number
  /** Accessible name, e.g. "Wheel load 471 N". */
  label: string
}

interface Props {
  /** The figure's accessible name and caption. */
  title: string
  /** Axis titles, with units. */
  xLabel: string
  yLabel: string
  series: readonly ChartSeries[]
  marker?: ChartMarker
  /** Reference lines, e.g. a load line and a sag marker; the y range includes them. */
  guides?: readonly ChartGuide[]
  legend?: boolean
  /** A caveat shown under the chart, e.g. that the overlays are hidden. */
  note?: string
}

const WIDTH = 360
const HEIGHT = 220
const MARGIN = { top: 10, right: 12, bottom: 40, left: 52 }
const PLOT = {
  left: MARGIN.left,
  right: WIDTH - MARGIN.right,
  top: MARGIN.top,
  bottom: HEIGHT - MARGIN.bottom,
}
const SERIES_COLOUR = '#2563eb'
const MARKER_COLOUR = '#dc2626'
const GUIDE_COLOUR = '#059669'

/** Round tick values covering [min, max], about `count` of them. */
function ticks(min: number, max: number, count = 5): number[] {
  const span = max - min
  if (!(span > 0)) return [min]
  const raw = span / count
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw
  const out: number[] = []
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) {
    out.push(Number(v.toFixed(10)))
  }
  return out
}

/** Data extent, padded so a flat series still gets a visible range. */
function extent(values: number[]): [number, number] {
  if (values.length === 0) return [0, 1]
  const min = Math.min(...values)
  const max = Math.max(...values)
  if (max - min > 1e-9) return [min, max]
  const pad = Math.abs(min) * 0.05 || 1
  return [min - pad, max + pad]
}

/** Runs of consecutive defined points; a run needs two points to draw. */
function segments(points: readonly ChartPoint[]): { x: number; y: number }[][] {
  const runs: { x: number; y: number }[][] = [[]]
  for (const { x, y } of points) {
    if (y === null || !Number.isFinite(y)) runs.push([])
    else runs.at(-1)!.push({ x, y })
  }
  return runs.filter((run) => run.length >= 2)
}

function faintFirst(series: readonly ChartSeries[]): ChartSeries[] {
  return [
    ...series.filter((s) => s.emphasis === 'faint'),
    ...series.filter((s) => s.emphasis !== 'faint'),
  ]
}

const label = (v: number) => String(Number(v.toPrecision(4)))

/** Hand-rolled SVG line chart: axis titles, gaps for nulls, a marker and a legend. */
export default function Chart({
  title,
  xLabel,
  yLabel,
  series,
  marker,
  guides = [],
  legend = false,
  note,
}: Props) {
  const captionId = useId()
  const all = series.flatMap((s) => s.points)
  const [x0, x1] = extent(all.map((p) => p.x))
  const [y0, y1] = extent([
    ...all.flatMap((p) => (p.y === null || !Number.isFinite(p.y) ? [] : [p.y])),
    ...guides.filter((g) => g.axis === 'y' && Number.isFinite(g.value)).map((g) => g.value),
  ])
  const yTicks = ticks(y0, y1)
  // Widen y to whole ticks so the curve doesn't touch the frame.
  const yStep = yTicks.length > 1 ? yTicks[1]! - yTicks[0]! : 0
  const yMin = yStep && yTicks[0]! > y0 ? yTicks[0]! - yStep : y0
  const yMax = yStep && yTicks.at(-1)! < y1 ? yTicks.at(-1)! + yStep : y1
  const sx = (x: number) => PLOT.left + ((x - x0) / (x1 - x0)) * (PLOT.right - PLOT.left)
  const sy = (y: number) => PLOT.bottom - ((y - yMin) / (yMax - yMin)) * (PLOT.bottom - PLOT.top)
  const allYTicks = ticks(yMin, yMax)

  return (
    <figure aria-labelledby={captionId} className="flex min-w-0 flex-1 flex-col gap-1">
      <figcaption id={captionId} className="text-sm font-semibold">
        {title}
      </figcaption>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="w-full text-slate-500"
        fontSize={11}
        fill="currentColor"
      >
        <g stroke="#e2e8f0">
          {allYTicks.map((v) => (
            <line key={v} x1={PLOT.left} x2={PLOT.right} y1={sy(v)} y2={sy(v)} />
          ))}
        </g>
        <g textAnchor="end">
          {allYTicks.map((v) => (
            <text key={v} x={PLOT.left - 6} y={sy(v)} dominantBaseline="middle">
              {label(v)}
            </text>
          ))}
        </g>
        <g textAnchor="middle">
          {ticks(x0, x1).map((v) => (
            <text key={v} x={sx(v)} y={PLOT.bottom + 14}>
              {label(v)}
            </text>
          ))}
        </g>
        <path
          d={`M${PLOT.left},${PLOT.top}V${PLOT.bottom}H${PLOT.right}`}
          fill="none"
          stroke="#94a3b8"
        />
        <text x={(PLOT.left + PLOT.right) / 2} y={HEIGHT - 6} textAnchor="middle">
          {xLabel}
        </text>
        <text
          transform={`translate(12 ${(PLOT.top + PLOT.bottom) / 2}) rotate(-90)`}
          textAnchor="middle"
        >
          {yLabel}
        </text>
        {/* Faint overlays first, so the bold curve sits on top. */}
        {faintFirst(series).map((s) => {
          const faint = s.emphasis === 'faint'
          return (
            <g
              key={s.id}
              data-series={s.id}
              fill="none"
              stroke={s.colour ?? SERIES_COLOUR}
              strokeOpacity={faint ? 0.35 : 1}
              strokeLinejoin="round"
            >
              {segments(s.points).map((run, i) => (
                <path
                  key={i}
                  strokeWidth={faint ? 1 : 2}
                  d={run.map((p, j) => `${j ? 'L' : 'M'}${sx(p.x)},${sy(p.y)}`).join('')}
                />
              ))}
            </g>
          )
        })}
        {guides
          .filter((g) => Number.isFinite(g.value))
          .map((g) => (
            <g key={g.label} role="img" aria-label={g.label}>
              {g.axis === 'x' ? (
                <line
                  x1={sx(g.value)}
                  x2={sx(g.value)}
                  y1={PLOT.top}
                  y2={PLOT.bottom}
                  stroke={GUIDE_COLOUR}
                  strokeDasharray="2 2"
                />
              ) : (
                <line
                  x1={PLOT.left}
                  x2={PLOT.right}
                  y1={sy(g.value)}
                  y2={sy(g.value)}
                  stroke={GUIDE_COLOUR}
                  strokeDasharray="2 2"
                />
              )}
            </g>
          ))}
        {marker && Number.isFinite(marker.x) && (
          <g role="img" aria-label={marker.label}>
            <line
              x1={sx(marker.x)}
              x2={sx(marker.x)}
              y1={PLOT.top}
              y2={PLOT.bottom}
              stroke={MARKER_COLOUR}
              strokeDasharray="4 3"
            />
          </g>
        )}
      </svg>
      {legend && (
        <ul
          aria-label={`${title} legend`}
          className="flex flex-wrap gap-x-3 text-xs text-slate-600"
        >
          {series.map((s) => (
            <li key={s.id} className="flex items-center gap-1">
              <span
                aria-hidden
                className="inline-block h-0.5 w-4"
                style={{
                  backgroundColor: s.colour ?? SERIES_COLOUR,
                  opacity: s.emphasis === 'faint' ? 0.35 : 1,
                }}
              />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      {note && <p className="text-xs text-slate-500">{note}</p>}
    </figure>
  )
}
