/**
 * Pure canvas drawing of the bike side-on. Takes the solver's points (world mm,
 * y up) and a viewport, and issues 2D context calls in CSS pixels.
 */

import type { BikePoints, Point } from '../geometry/solve'
import { toScreen, type Viewport } from './viewport'

const COLOURS = {
  ground: '#94a3b8',
  tyre: '#1e293b',
  frame: '#2563eb',
  fork: '#475569',
  link: '#0891b2',
  shock: '#ea580c',
  axlePath: '#64748b',
  chain: '#334155',
  pivot: '#0f172a',
  pivotCentre: '#ffffff',
}

/** Fill for the pivots a flip chip moves. */
export const CHIP_PIVOT_COLOUR = '#db2777'
/** Opacity of the other chip combinations' axle paths. */
const GHOST_ALPHA = 0.35

/** A full-suspension rear end, in the ground-stance frame (mm, y up). */
export interface LinkageDrawing {
  /** Each body's points in order; 3+ points close into a plate. */
  bodies: Point[][]
  /** Pivots no chip moves. */
  pivots: Point[]
  /** Pivots some chip moves, drawn in the highlight colour. */
  chipPivots: Point[]
  /** Body eye, shaft eye. */
  shock: [Point, Point]
  /** The rear axle over the full stroke. */
  axlePath: Point[]
  /** The other chip combinations' axle paths, drawn ghosted. */
  ghostAxlePaths: Point[][]
  /**
   * The chain's tension run, from the bottom of the chainring over the
   * sprockets to the bottom of the cog; drawn closed back to the chainring.
   */
  chain: Point[]
}

export function draw(
  ctx: CanvasRenderingContext2D,
  points: BikePoints,
  viewport: Viewport,
  linkage: LinkageDrawing | null = null,
): void {
  const s = (p: Point) => toScreen(viewport, p)
  const { dpr, cssWidth, cssHeight, scale } = viewport

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cssWidth, cssHeight)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const line = (a: Point, b: Point) => {
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
  }

  // Ground.
  ctx.beginPath()
  ctx.strokeStyle = COLOURS.ground
  ctx.lineWidth = 1
  line({ x: 0, y: viewport.offsetY }, { x: cssWidth, y: viewport.offsetY })
  ctx.stroke()

  // Tyres, outlined at their outer radius so they sit on the ground line.
  ctx.strokeStyle = COLOURS.tyre
  ctx.lineWidth = Math.max(2, 8 * scale)
  for (const [axle, radius] of [
    [points.rearAxle, points.rearRadius],
    [points.frontAxle, points.frontRadius],
  ] as const) {
    const c = s(axle)
    ctx.beginPath()
    ctx.arc(c.x, c.y, radius * scale, 0, Math.PI * 2)
    ctx.stroke()
  }

  // Fork: steerer down to the crown, then the legs out to the axle.
  ctx.beginPath()
  ctx.strokeStyle = COLOURS.fork
  ctx.lineWidth = Math.max(2, 32 * scale)
  line(s(points.headTubeBottom), s(points.crown))
  line(s(points.crown), s(points.frontAxle))
  ctx.stroke()

  // Frame tubes. A linkage replaces the fixed chainstay and seatstay.
  ctx.beginPath()
  ctx.strokeStyle = COLOURS.frame
  ctx.lineWidth = Math.max(2, 36 * scale)
  line(s(points.headTubeTop), s(points.seatTubeTop))
  line(s(points.bb), s(points.headTubeBottom))
  line(s(points.bb), s(points.seatTubeTop))
  line(s(points.headTubeTop), s(points.headTubeBottom))
  if (!linkage) {
    line(s(points.rearAxle), s(points.bb))
    line(s(points.rearAxle), s(points.seatTubeTop))
  }
  ctx.stroke()

  if (linkage) drawLinkage(ctx, linkage, viewport)
}

function drawLinkage(ctx: CanvasRenderingContext2D, linkage: LinkageDrawing, viewport: Viewport) {
  const s = (p: Point) => toScreen(viewport, p)
  const { scale } = viewport

  const polyline = (path: Point[], closed: boolean) => {
    const [first, ...rest] = path.map(s)
    if (!first) return
    ctx.moveTo(first.x, first.y)
    for (const p of rest) ctx.lineTo(p.x, p.y)
    if (closed) ctx.lineTo(first.x, first.y)
  }

  // Axle paths, under everything else: the other chip combinations ghosted.
  ctx.strokeStyle = COLOURS.axlePath
  if (linkage.ghostAxlePaths.length > 0) {
    ctx.beginPath()
    ctx.globalAlpha = GHOST_ALPHA
    ctx.lineWidth = 1
    for (const path of linkage.ghostAxlePaths) polyline(path, false)
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  ctx.beginPath()
  ctx.lineWidth = 1.5
  polyline(linkage.axlePath, false)
  ctx.stroke()

  ctx.beginPath()
  ctx.strokeStyle = COLOURS.chain
  ctx.lineWidth = Math.max(1, 6 * scale)
  polyline(linkage.chain, true)
  ctx.stroke()

  ctx.beginPath()
  ctx.strokeStyle = COLOURS.link
  ctx.lineWidth = Math.max(2, 20 * scale)
  for (const body of linkage.bodies) polyline(body, body.length >= 3)
  ctx.stroke()

  ctx.beginPath()
  ctx.strokeStyle = COLOURS.shock
  ctx.lineWidth = Math.max(2, 24 * scale)
  polyline(linkage.shock, false)
  ctx.stroke()

  // Pivots: filled, so they never count as stroked tyre outlines.
  const circles = (pivots: Point[], colour: string, radius: number) => {
    ctx.fillStyle = colour
    for (const pivot of pivots) {
      const c = s(pivot)
      ctx.beginPath()
      ctx.arc(c.x, c.y, radius, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  const outer = Math.max(3, 9 * scale)
  const centre = Math.max(1.5, 4 * scale)
  circles(linkage.pivots, COLOURS.pivot, outer)
  if (linkage.chipPivots.length > 0) circles(linkage.chipPivots, CHIP_PIVOT_COLOUR, outer)
  circles([...linkage.pivots, ...linkage.chipPivots], COLOURS.pivotCentre, centre)
}
