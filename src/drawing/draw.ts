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
}

export function draw(ctx: CanvasRenderingContext2D, points: BikePoints, viewport: Viewport): void {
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

  // Frame tubes.
  ctx.beginPath()
  ctx.strokeStyle = COLOURS.frame
  ctx.lineWidth = Math.max(2, 36 * scale)
  line(s(points.headTubeTop), s(points.seatTubeTop))
  line(s(points.bb), s(points.headTubeBottom))
  line(s(points.bb), s(points.seatTubeTop))
  line(s(points.headTubeTop), s(points.headTubeBottom))
  line(s(points.rearAxle), s(points.bb))
  line(s(points.rearAxle), s(points.seatTubeTop))
  ctx.stroke()
}
