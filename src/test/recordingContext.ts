import type { Point } from '../geometry/solve'

export interface Call {
  name: string
  args: unknown[]
}

interface Arc {
  x: number
  y: number
  radius: number
}

type Segment = [Point, Point]

/**
 * A fake 2D context that records every call and tracks stroked paths, so
 * tests can assert on what was drawn without a real canvas.
 */
export function recordingContext() {
  const calls: Call[] = []
  const stroked: { segments: Segment[]; arcs: Arc[] }[] = []
  let segments: Segment[] = []
  let arcs: Arc[] = []
  let cursor: Point | null = null

  const methods: Record<string, (...args: number[]) => void> = {
    beginPath: () => {
      segments = []
      arcs = []
      cursor = null
    },
    moveTo: (x, y) => {
      cursor = { x, y }
    },
    lineTo: (x, y) => {
      if (cursor) segments.push([cursor, { x, y }])
      cursor = { x, y }
    },
    arc: (x, y, radius) => {
      arcs.push({ x, y, radius })
    },
    stroke: () => {
      stroked.push({ segments, arcs })
    },
  }

  const context = new Proxy({} as Record<string | symbol, unknown>, {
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

  return {
    context,
    calls,
    /** True if a stroked path contains the segment a → b (either direction). */
    hasStrokedSegment(a: Point, b: Point) {
      return stroked.some((path) =>
        path.segments.some(([p, q]) => (near(p, a) && near(q, b)) || (near(p, b) && near(q, a))),
      )
    },
    strokedArcs() {
      return stroked.flatMap((path) => path.arcs)
    },
  }
}
