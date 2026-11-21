import { GENERIC_TRAIL } from '../geometry/genericTrail'
import { solve, type BikePoints, type Point } from '../geometry/solve'
import { draw } from './draw'
import { bikeBounds, fitViewport, toScreen } from './viewport'
import { recordingContext } from '../test/recordingContext'

function trailPoints(): BikePoints {
  const result = solve(GENERIC_TRAIL)
  if (!result.ok) throw new Error(result.error.message)
  return result.points
}

function setup(dpr = 1) {
  const points = trailPoints()
  const viewport = fitViewport(
    bikeBounds(points),
    { width: 1000, height: 600, dpr },
    { padding: 40 },
  )
  const ctx = recordingContext()
  draw(ctx.context, points, viewport)
  const s = (p: Point) => toScreen(viewport, p)
  return { points, viewport, ctx, s }
}

describe('draw', () => {
  it('strokes each frame tube', () => {
    const { points: p, ctx, s } = setup()

    const tubes: [string, Point, Point][] = [
      ['top tube', p.headTubeTop, p.seatTubeTop],
      ['down tube', p.bb, p.headTubeBottom],
      ['seat tube', p.bb, p.seatTubeTop],
      ['head tube', p.headTubeTop, p.headTubeBottom],
      ['chainstay', p.rearAxle, p.bb],
      ['seatstay', p.rearAxle, p.seatTubeTop],
    ]
    for (const [name, a, b] of tubes) {
      expect(ctx.hasStrokedSegment(s(a), s(b)), name).toBe(true)
    }
  })

  it('strokes the fork as steerer-to-crown then crown-to-axle', () => {
    const { points: p, ctx, s } = setup()

    expect(ctx.hasStrokedSegment(s(p.headTubeBottom), s(p.crown))).toBe(true)
    expect(ctx.hasStrokedSegment(s(p.crown), s(p.frontAxle))).toBe(true)
  })

  it('strokes a horizontal ground line across the canvas at y = 0', () => {
    const { ctx, viewport } = setup()

    expect(
      ctx.hasStrokedSegment({ x: 0, y: viewport.offsetY }, { x: 1000, y: viewport.offsetY }),
    ).toBe(true)
  })

  it('draws both tyres as arcs with radii equal to wheel radius × scale', () => {
    const { points: p, ctx, s, viewport } = setup()

    const arcs = ctx.strokedArcs()
    expect(arcs).toHaveLength(2)
    const rear = arcs.find((a) => Math.abs(a.x - s(p.rearAxle).x) < 1e-6)
    const front = arcs.find((a) => Math.abs(a.x - s(p.frontAxle).x) < 1e-6)
    expect(rear?.radius).toBeCloseTo(p.rearRadius * viewport.scale)
    expect(front?.radius).toBeCloseTo(p.frontRadius * viewport.scale)
    expect(rear?.y).toBeCloseTo(s(p.rearAxle).y)
    expect(front?.y).toBeCloseTo(s(p.frontAxle).y)
  })

  it('applies the device pixel ratio as the backing transform and clears first', () => {
    const { ctx } = setup(2)

    expect(ctx.calls[0]).toEqual({ name: 'setTransform', args: [2, 0, 0, 2, 0, 0] })
    expect(ctx.calls.some((c) => c.name === 'clearRect')).toBe(true)
  })
})
