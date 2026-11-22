import { GENERIC_TRAIL } from '../test/genericTrail'
import { solve, type BikePoints, type Point } from '../geometry/solve'
import { draw, type LinkageDrawing } from './draw'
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

  it('draws no linkage for a rigid bike: only the two tyre arcs, nothing filled', () => {
    const { ctx } = setup()

    expect(ctx.calls.filter((c) => c.name === 'arc')).toHaveLength(2)
    expect(ctx.calls.some((c) => c.name === 'fill')).toBe(false)
  })
})

describe('draw: suspension bike', () => {
  // A hand-placed single pivot in stance coordinates (mm): the swingarm runs
  // from the main pivot to the axle and up to the shock eye.
  function setupLinkage() {
    const points = trailPoints()
    const main = { x: -60, y: 390 }
    const eye = { x: -40, y: 500 }
    const frameEye = { x: 150, y: 500 }
    const linkage: LinkageDrawing = {
      bodies: [
        [main, frameEye],
        [main, points.rearAxle, eye],
      ],
      pivots: [main, eye, frameEye],
      shock: [frameEye, eye],
      axlePath: [
        points.rearAxle,
        { x: points.rearAxle.x + 5, y: points.rearAxle.y + 60 },
        { x: points.rearAxle.x + 8, y: points.rearAxle.y + 120 },
      ],
    }
    const viewport = fitViewport(
      bikeBounds(points),
      { width: 1000, height: 600, dpr: 1 },
      { padding: 40 },
    )
    const ctx = recordingContext()
    draw(ctx.context, points, viewport, linkage)
    const s = (p: Point) => toScreen(viewport, p)
    return { points, linkage, ctx, s }
  }

  it('strokes each body as lines through its points, closing plates of 3+ points', () => {
    const { points: p, ctx, s } = setupLinkage()
    const main = { x: -60, y: 390 }
    const eye = { x: -40, y: 500 }

    expect(ctx.hasStrokedSegment(s(main), s({ x: 150, y: 500 }))).toBe(true)
    expect(ctx.hasStrokedSegment(s(main), s(p.rearAxle))).toBe(true)
    expect(ctx.hasStrokedSegment(s(p.rearAxle), s(eye))).toBe(true)
    expect(ctx.hasStrokedSegment(s(eye), s(main))).toBe(true)
  })

  it('strokes the shock from eye to eye and the axle path as a polyline', () => {
    const { linkage, ctx, s } = setupLinkage()

    expect(ctx.hasStrokedSegment(s(linkage.shock[0]), s(linkage.shock[1]))).toBe(true)
    const [a, b, c] = linkage.axlePath
    expect(ctx.hasStrokedSegment(s(a!), s(b!))).toBe(true)
    expect(ctx.hasStrokedSegment(s(b!), s(c!))).toBe(true)
  })

  it('draws a filled circle at each pivot', () => {
    const { linkage, ctx, s } = setupLinkage()

    for (const pivot of linkage.pivots) {
      const at = s(pivot)
      const circle = ctx.calls.findIndex(
        (c) =>
          c.name === 'arc' &&
          Math.abs((c.args[0] as number) - at.x) < 1e-6 &&
          Math.abs((c.args[1] as number) - at.y) < 1e-6,
      )
      expect(circle).toBeGreaterThan(-1)
      expect(ctx.calls.slice(circle).some((c) => c.name === 'fill')).toBe(true)
    }
  })

  it('does not draw the fixed chainstay and seatstay', () => {
    const { points: p, ctx, s } = setupLinkage()

    expect(ctx.hasStrokedSegment(s(p.rearAxle), s(p.bb))).toBe(false)
    expect(ctx.hasStrokedSegment(s(p.rearAxle), s(p.seatTubeTop))).toBe(false)
    // The front triangle stays.
    expect(ctx.hasStrokedSegment(s(p.bb), s(p.seatTubeTop))).toBe(true)
  })
})
