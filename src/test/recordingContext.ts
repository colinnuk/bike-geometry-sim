import type { Point } from '../geometry/solve'

export interface Call {
  name: string
  args: unknown[]
}

interface Arc {
  x: number
  y: number
  radius: number
  /** True for a whole circle (a tyre or pivot rather than a chain wrap). */
  full: boolean
}

type Segment = [Point, Point]

interface Path {
  segments: Segment[]
  arcs: Arc[]
  /** The style in force when the path was stroked or filled. */
  lineWidth: number
  style: unknown
}

/**
 * A fake 2D context that records every call and tracks stroked and filled
 * paths, so tests can assert on what was drawn without a real canvas. Like a
 * real context, `arc` joins the current point to the arc's start with a line
 * and leaves the current point at its end, and `closePath` joins back to the
 * subpath's start.
 */
export function recordingContext() {
  const calls: Call[] = []
  const stroked: Path[] = []
  const filled: Path[] = []
  let segments: Segment[] = []
  let arcs: Arc[] = []
  let cursor: Point | null = null
  let start: Point | null = null
  const state: Record<string | symbol, unknown> = {}

  const lineTo = (p: Point) => {
    if (cursor) segments.push([cursor, p])
    else start = p
    cursor = p
  }

  const methods: Record<string, (...args: number[]) => void> = {
    beginPath: () => {
      segments = []
      arcs = []
      cursor = null
      start = null
    },
    moveTo: (x, y) => {
      cursor = { x, y }
      start = cursor
    },
    lineTo: (x, y) => lineTo({ x, y }),
    arc: (x, y, radius, from = 0, to = 0) => {
      arcs.push({ x, y, radius, full: Math.abs(to - from) >= 2 * Math.PI - 1e-9 })
      lineTo({ x: x + radius * Math.cos(from), y: y + radius * Math.sin(from) })
      cursor = { x: x + radius * Math.cos(to), y: y + radius * Math.sin(to) }
    },
    closePath: () => {
      if (cursor && start) segments.push([cursor, start])
      cursor = start
    },
    stroke: () => {
      stroked.push({ segments, arcs, lineWidth: Number(state.lineWidth), style: state.strokeStyle })
    },
    fill: () => {
      filled.push({ segments, arcs, lineWidth: Number(state.lineWidth), style: state.fillStyle })
    },
  }

  const context = new Proxy(state, {
    get(target, prop) {
      if (prop in target) return target[prop]
      return (...args: number[]) => {
        calls.push({ name: String(prop), args })
        methods[String(prop)]?.(...args)
      }
    },
    set(target, prop, value) {
      target[prop] = value
      calls.push({ name: `set ${String(prop)}`, args: [value] })
      return true
    },
  }) as unknown as CanvasRenderingContext2D

  const near = (a: Point, b: Point) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6
  const has = ([p, q]: Segment, a: Point, b: Point) =>
    (near(p, a) && near(q, b)) || (near(p, b) && near(q, a))

  return {
    context,
    calls,
    /** True if a stroked path contains the segment a → b (either direction). */
    hasStrokedSegment(a: Point, b: Point) {
      return stroked.some((path) => path.segments.some((s) => has(s, a, b)))
    },
    /** The line width a → b was last stroked at, or undefined if it never was. */
    strokeWidthOf(a: Point, b: Point) {
      return [...stroked].reverse().find((path) => path.segments.some((s) => has(s, a, b)))
        ?.lineWidth
    },
    /** True if a filled path contains the segment a → b (either direction). */
    hasFilledSegment(a: Point, b: Point) {
      return filled.some((path) => path.segments.some((s) => has(s, a, b)))
    },
    /** Every stroked path: its segments, arcs and the style it was stroked with. */
    strokedPaths(): readonly Path[] {
      return stroked
    },
    strokedArcs() {
      return stroked.flatMap((path) => path.arcs)
    },
    /** Every filled path's arcs. */
    filledArcs() {
      return filled.flatMap((path) => path.arcs)
    },
  }
}
