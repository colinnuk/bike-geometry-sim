/**
 * The rear suspension's virtual pivot: the instant centre (IC) of the body
 * carrying the rear axle, relative to the frame. Drawn over the bike as a
 * marker at the IC, a faint trace of its path over the travel, and the two
 * lines anti-squat is built from: the axle-to-IC line and the chain's tension
 * line.
 *
 * The IC can be far off the canvas or at infinity, so nothing here feeds the
 * viewport's fit: every line is clipped to the canvas in screen space, and an
 * IC off the canvas is shown as an arrow at the edge pointing its way.
 */

import type { Point } from '../geometry/solve'
import type { ChainWrap, InstantCentre } from '../suspension/kinematics'
import { toScreen, type Viewport } from './viewport'

/** The virtual pivot at the drawn pose, in the ground stance (mm, y up). */
export interface VirtualPivotDrawing {
  /** The axle body's IC: a point, or the axle line's direction when at infinity; null when undefined. */
  centre: InstantCentre | null
  /** The rear axle at this pose. */
  axle: Point
  /**
   * The IC's path over the whole travel, frame-relative, so it follows the
   * frame's stance. Split into runs wherever it passes through infinity.
   */
  path: Point[][]
}

export const VIRTUAL_PIVOT_COLOUR = '#7c3aed'
/** The chain's tension line, extended. */
export const CHAIN_LINE_COLOUR = '#0d9488'
/** Opacity of the IC's path. */
const PATH_ALPHA = 0.45
/** Opacity of the axle-to-IC and chain lines. */
const LINE_ALPHA = 0.7
/** Dash pattern (CSS px) of the defining lines. */
const DASH = [6, 4]
/** How far inside the canvas edge (CSS px) an off-canvas IC's arrow sits. */
export const EDGE_INSET = 14
/** Marker radius (CSS px). */
const MARKER_RADIUS = 6
/** Arrow length (CSS px). */
const ARROW = 12

interface Rect {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** The canvas in CSS px, grown (or shrunk, for a negative margin) by `margin` each side. */
export function canvasRect(viewport: Viewport, margin = 0): Rect {
  return {
    minX: -margin,
    minY: -margin,
    maxX: viewport.cssWidth + margin,
    maxY: viewport.cssHeight + margin,
  }
}

/**
 * Liang–Barsky: the parameters [t0, t1] of `from + t·d` inside `rect`, with t
 * limited to [lo, hi] (±Infinity for a ray or a line); null when it misses.
 */
function clipParams(
  from: Point,
  d: Point,
  rect: Rect,
  lo: number,
  hi: number,
): [number, number] | null {
  let t0 = lo
  let t1 = hi
  const edges: [number, number][] = [
    [-d.x, from.x - rect.minX],
    [d.x, rect.maxX - from.x],
    [-d.y, from.y - rect.minY],
    [d.y, rect.maxY - from.y],
  ]
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null
    } else {
      const t = q / p
      if (p < 0) t0 = Math.max(t0, t)
      else t1 = Math.min(t1, t)
    }
  }
  return t0 <= t1 ? [t0, t1] : null
}

const along = (from: Point, d: Point, t: number): Point => ({
  x: from.x + t * d.x,
  y: from.y + t * d.y,
})

/** The part of segment a → b inside `rect`, or null. */
export function clipSegment(a: Point, b: Point, rect: Rect): [Point, Point] | null {
  const d = { x: b.x - a.x, y: b.y - a.y }
  const t = clipParams(a, d, rect, 0, 1)
  return t && [along(a, d, t[0]), along(a, d, t[1])]
}

/** The part of the infinite line through `point` along `direction` inside `rect`, or null. */
export function clipLine(point: Point, direction: Point, rect: Rect): [Point, Point] | null {
  if (direction.x === 0 && direction.y === 0) return null
  const t = clipParams(point, direction, rect, -Infinity, Infinity)
  return t && [along(point, direction, t[0]), along(point, direction, t[1])]
}

/**
 * Where the ray from `from` (inside `rect`) along `direction` leaves `rect`,
 * or null when `from` is outside it or the direction is zero.
 */
export function rayExit(from: Point, direction: Point, rect: Rect): Point | null {
  if (direction.x === 0 && direction.y === 0) return null
  const t = clipParams(from, direction, rect, 0, Infinity)
  return t && t[0] === 0 ? along(from, direction, t[1]) : null
}

const inside = (p: Point, rect: Rect) =>
  p.x >= rect.minX && p.x <= rect.maxX && p.y >= rect.minY && p.y <= rect.maxY

/** A world direction (y up) on screen (y down). */
const screenDirection = (d: Point): Point => ({ x: d.x, y: -d.y })

/**
 * Splits a path of ICs (frame-relative, mm) into runs wherever it passes
 * through infinity: at a sample with no finite IC, or where the line from the
 * axle to the IC flips round (the IC ran off one end of the line and came back
 * from the other).
 */
export function icPathRuns(
  samples: readonly { centre: InstantCentre | null; axle: Point }[],
): Point[][] {
  const runs: Point[][] = []
  let run: Point[] = []
  let lastArm: Point | null = null
  for (const { centre, axle } of samples) {
    if (centre?.kind !== 'point') {
      if (run.length > 0) runs.push(run)
      run = []
      lastArm = null
      continue
    }
    const arm = { x: centre.x - axle.x, y: centre.y - axle.y }
    if (lastArm && arm.x * lastArm.x + arm.y * lastArm.y < 0) {
      runs.push(run)
      run = []
    }
    run.push({ x: centre.x, y: centre.y })
    lastArm = arm
  }
  if (run.length > 0) runs.push(run)
  return runs.filter((r) => r.length > 0)
}

/**
 * The chain's tension segment into the cog (the last wrap), from where it
 * leaves the sprocket before; null with fewer than two wraps.
 */
export function chainTensionLine(chain: readonly ChainWrap[]): [Point, Point] | null {
  const cog = chain.at(-1)
  const before = chain.at(-2)
  if (!cog || !before) return null
  const angle = Math.atan2(before.from.y - before.centre.y, before.from.x - before.centre.x)
  const leaves = {
    x: before.centre.x + before.radius * Math.cos(angle + before.sweep),
    y: before.centre.y + before.radius * Math.sin(angle + before.sweep),
  }
  return [leaves, cog.from]
}

/** Where an off-canvas IC is shown: an arrow at the canvas edge, pointing out along `direction` (screen). */
export interface EdgeArrow {
  tip: Point
  direction: Point
}

/**
 * The IC on screen: `marker` where it is on the canvas, otherwise `arrows`
 * at the edge along the axle line toward it (both ways for an IC at infinity,
 * which lies off both ends).
 */
export function icOnScreen(
  centre: InstantCentre,
  axle: Point,
  viewport: Viewport,
): { marker: Point | null; arrows: EdgeArrow[] } {
  const rect = canvasRect(viewport, -EDGE_INSET)
  const a = toScreen(viewport, axle)
  const arrowsAlong = (directions: Point[]) =>
    directions.flatMap((direction) => {
      const tip = rayExit(a, direction, rect)
      return tip ? [{ tip, direction }] : []
    })
  if (centre.kind === 'infinite') {
    const d = screenDirection(centre.direction)
    return { marker: null, arrows: arrowsAlong([d, { x: -d.x, y: -d.y }]) }
  }
  const c = toScreen(viewport, centre)
  if (inside(c, rect)) return { marker: c, arrows: [] }
  return { marker: null, arrows: arrowsAlong([{ x: c.x - a.x, y: c.y - a.y }]) }
}

/** Distance from the axle to the IC, for the edge arrow's label: m to 0.1 m, km past 1 km. */
export function armLength(centre: InstantCentre, axle: Point): string {
  if (centre.kind === 'infinite') return '∞'
  const metres = Math.hypot(centre.x - axle.x, centre.y - axle.y) / 1000
  return metres < 1000 ? `${metres.toFixed(1)} m` : `${(metres / 1000).toFixed(1)} km`
}

/**
 * Draws the virtual pivot over the bike: the IC's path, the axle-to-IC and
 * chain lines, then the IC marker (or edge arrows). `chain` is the main
 * chain's wraps in the stance.
 */
export function drawVirtualPivot(
  ctx: CanvasRenderingContext2D,
  pivot: VirtualPivotDrawing,
  chain: readonly ChainWrap[],
  viewport: Viewport,
): void {
  const s = (p: Point) => toScreen(viewport, p)
  // Paths and lines are clipped a little outside the canvas, so their ends never show.
  const clip = canvasRect(viewport, 10)

  ctx.save()
  ctx.lineCap = 'round'

  // The IC's path over the travel, each run clipped segment by segment.
  ctx.beginPath()
  ctx.globalAlpha = PATH_ALPHA
  ctx.strokeStyle = VIRTUAL_PIVOT_COLOUR
  ctx.lineWidth = 1.5
  for (const run of pivot.path) {
    for (let i = 1; i < run.length; i++) {
      const part = clipSegment(s(run[i - 1]!), s(run[i]!), clip)
      if (!part) continue
      ctx.moveTo(part[0].x, part[0].y)
      ctx.lineTo(part[1].x, part[1].y)
    }
  }
  ctx.stroke()

  // The lines anti-squat is built from, dashed and right across the canvas.
  ctx.globalAlpha = LINE_ALPHA
  ctx.lineWidth = 1
  ctx.setLineDash(DASH)
  const line = (colour: string, point: Point, direction: Point) => {
    const part = clipLine(point, direction, clip)
    if (!part) return
    ctx.beginPath()
    ctx.strokeStyle = colour
    ctx.moveTo(part[0].x, part[0].y)
    ctx.lineTo(part[1].x, part[1].y)
    ctx.stroke()
  }
  const axle = s(pivot.axle)
  const { centre } = pivot
  if (centre) {
    const toward =
      centre.kind === 'point'
        ? { x: s(centre).x - axle.x, y: s(centre).y - axle.y }
        : screenDirection(centre.direction)
    line(VIRTUAL_PIVOT_COLOUR, axle, toward)
  }
  const tension = chainTensionLine(chain)
  if (tension) {
    const [p, q] = tension.map(s) as [Point, Point]
    line(CHAIN_LINE_COLOUR, p, { x: q.x - p.x, y: q.y - p.y })
  }
  ctx.setLineDash([])
  ctx.globalAlpha = 1

  if (centre) {
    const { marker, arrows } = icOnScreen(centre, pivot.axle, viewport)
    ctx.fillStyle = VIRTUAL_PIVOT_COLOUR
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 2
    if (marker) {
      // A ringed dot with a cross through it.
      ctx.beginPath()
      ctx.arc(marker.x, marker.y, MARKER_RADIUS, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.beginPath()
      ctx.strokeStyle = VIRTUAL_PIVOT_COLOUR
      ctx.lineWidth = 1.5
      for (const [dx, dy] of [
        [1, 0],
        [0, 1],
      ] as const) {
        const r = MARKER_RADIUS + 5
        ctx.moveTo(marker.x - dx * r, marker.y - dy * r)
        ctx.lineTo(marker.x + dx * r, marker.y + dy * r)
      }
      ctx.stroke()
    }
    ctx.font = '11px system-ui, sans-serif'
    ctx.textBaseline = 'middle'
    for (const { tip, direction } of arrows) {
      const length = Math.hypot(direction.x, direction.y)
      const u = { x: direction.x / length, y: direction.y / length }
      const back = { x: tip.x - u.x * ARROW, y: tip.y - u.y * ARROW }
      const side = { x: -u.y * (ARROW / 2), y: u.x * (ARROW / 2) }
      ctx.beginPath()
      ctx.moveTo(tip.x, tip.y)
      ctx.lineTo(back.x + side.x, back.y + side.y)
      ctx.lineTo(back.x - side.x, back.y - side.y)
      ctx.closePath()
      ctx.fill()
      // The label sits inward of the arrow, on whichever side keeps it on the canvas.
      const label = `IC ${armLength(centre, pivot.axle)}`
      ctx.textAlign = u.x > 0.3 ? 'right' : u.x < -0.3 ? 'left' : 'center'
      ctx.fillText(label, back.x - u.x * 4, back.y - u.y * 14)
    }
  }
  ctx.restore()
}
