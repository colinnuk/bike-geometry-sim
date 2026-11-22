import { GENERIC_TRAIL, GENERIC_TRAIL_SUSPENSION } from '../test/genericTrail'
import { livePose } from '../app/appState'
import { initWorkingCopy } from '../editing/workingCopy'
import { solve, type BikePoints, type Point } from '../geometry/solve'
import type { Suspension } from '../library/bikeSchema'
import { CHIP_PIVOT_COLOUR, draw, type LinkageDrawing } from './draw'
import { bikeBounds, fitViewport, toScreen } from './viewport'
import { recordingContext } from '../test/recordingContext'
import { sprocketRadius } from '../suspension/kinematics'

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
      pivots: [main, eye],
      chipPivots: [frameEye],
      shock: [frameEye, eye],
      axlePath: [
        points.rearAxle,
        { x: points.rearAxle.x + 5, y: points.rearAxle.y + 60 },
        { x: points.rearAxle.x + 8, y: points.rearAxle.y + 120 },
      ],
      ghostAxlePaths: [
        [
          { x: points.rearAxle.x - 10, y: points.rearAxle.y },
          { x: points.rearAxle.x - 6, y: points.rearAxle.y + 125 },
        ],
      ],
      chain: [
        { x: points.bb.x, y: points.bb.y - 65 },
        { x: points.bb.x + 65, y: points.bb.y },
        { x: points.bb.x, y: points.bb.y + 65 },
        { x: points.rearAxle.x, y: points.rearAxle.y + 20 },
        { x: points.rearAxle.x - 20, y: points.rearAxle.y },
        { x: points.rearAxle.x, y: points.rearAxle.y - 20 },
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

  /** Index of the first arc centred on `at`, or -1. */
  function arcAt(ctx: ReturnType<typeof recordingContext>, at: Point) {
    return ctx.calls.findIndex(
      (c) =>
        c.name === 'arc' &&
        Math.abs((c.args[0] as number) - at.x) < 1e-6 &&
        Math.abs((c.args[1] as number) - at.y) < 1e-6,
    )
  }

  /** The value `property` was last set to before call `index`. */
  function styleAt(ctx: ReturnType<typeof recordingContext>, index: number, property: string) {
    const sets = ctx.calls.slice(0, index).filter((c) => c.name === `set ${property}`)
    return sets.at(-1)?.args[0]
  }

  it('draws a filled circle at each pivot, chip-moved ones included', () => {
    const { linkage, ctx, s } = setupLinkage()

    for (const pivot of [...linkage.pivots, ...linkage.chipPivots]) {
      const circle = arcAt(ctx, s(pivot))
      expect(circle).toBeGreaterThan(-1)
      expect(ctx.calls.slice(circle).some((c) => c.name === 'fill')).toBe(true)
    }
  })

  it('fills chip-moved pivots in the highlight colour', () => {
    const { linkage, ctx, s } = setupLinkage()

    const chip = arcAt(ctx, s(linkage.chipPivots[0]!))
    expect(styleAt(ctx, chip, 'fillStyle')).toBe(CHIP_PIVOT_COLOUR)
    const plain = arcAt(ctx, s(linkage.pivots[0]!))
    expect(styleAt(ctx, plain, 'fillStyle')).not.toBe(CHIP_PIVOT_COLOUR)
  })

  it('strokes the other combinations’ axle paths ghosted: fainter and thinner', () => {
    const { linkage, ctx, s } = setupLinkage()
    const [a, b] = linkage.ghostAxlePaths[0]!

    expect(ctx.hasStrokedSegment(s(a!), s(b!))).toBe(true)
    const ghost = ctx.calls.findIndex((c) => c.name === 'moveTo' && c.args[0] === s(a!).x)
    const active = ctx.calls.findIndex(
      (c) => c.name === 'moveTo' && c.args[0] === s(linkage.axlePath[0]!).x,
    )
    expect(Number(styleAt(ctx, ghost, 'globalAlpha'))).toBeLessThan(1)
    expect(Number(styleAt(ctx, ghost, 'lineWidth'))).toBeLessThan(
      Number(styleAt(ctx, active, 'lineWidth')),
    )
    expect(styleAt(ctx, active, 'globalAlpha')).toBe(1)
  })

  it('draws no ghosts and no highlight when there are none', () => {
    const points = trailPoints()
    const viewport = fitViewport(
      bikeBounds(points),
      { width: 1000, height: 600, dpr: 1 },
      {
        padding: 40,
      },
    )
    const ctx = recordingContext()
    const { linkage } = setupLinkage()
    draw(ctx.context, points, viewport, { ...linkage, ghostAxlePaths: [], chipPivots: [] })

    expect(ctx.calls.some((c) => c.name === 'set globalAlpha' && Number(c.args[0]) < 1)).toBe(false)
    expect(
      ctx.calls.some((c) => c.name === 'set fillStyle' && c.args[0] === CHIP_PIVOT_COLOUR),
    ).toBe(false)
  })

  it('strokes the chain round the sprockets, closing it back to the chainring', () => {
    const { linkage, ctx, s } = setupLinkage()
    const chain = linkage.chain.map(s)

    chain.slice(1).forEach((p, i) => expect(ctx.hasStrokedSegment(chain[i]!, p)).toBe(true))
    expect(ctx.hasStrokedSegment(chain.at(-1)!, chain[0]!)).toBe(true)
  })

  it('does not draw the fixed chainstay and seatstay', () => {
    const { points: p, ctx, s } = setupLinkage()

    expect(ctx.hasStrokedSegment(s(p.rearAxle), s(p.bb))).toBe(false)
    expect(ctx.hasStrokedSegment(s(p.rearAxle), s(p.seatTubeTop))).toBe(false)
    // The front triangle stays.
    expect(ctx.hasStrokedSegment(s(p.bb), s(p.seatTubeTop))).toBe(true)
  })
})

describe('draw: chip overlays on the live pose', () => {
  const geometry = { ...GENERIC_TRAIL, fork: { ...GENERIC_TRAIL.fork, travel: 150 } }

  function linkageFor(suspension: Suspension) {
    const pose = livePose(initWorkingCopy(geometry, suspension), { front: 0, rear: 0 })
    if (!pose?.linkage) throw new Error('no linkage')
    return pose.linkage
  }

  /** The trail bike with four more two-position chips that move nothing: 32 combinations. */
  function overCap(): Suspension {
    const extra = ['a', 'b', 'c', 'd'].map((id) => ({
      id,
      label: id,
      default: 'one',
      positions: [
        { id: 'one', label: 'One', points: {} },
        { id: 'two', label: 'Two', points: {} },
      ],
    }))
    return {
      ...GENERIC_TRAIL_SUSPENSION,
      chips: [...GENERIC_TRAIL_SUSPENSION.chips!, ...extra],
    }
  }

  it('ghosts the other combination’s axle path, and draws it', () => {
    const linkage = linkageFor(GENERIC_TRAIL_SUSPENSION)
    expect(linkage.ghostAxlePaths).toHaveLength(1)
    // The low mount re-assembles the linkage, so its top-out axle sits elsewhere.
    const ghost = linkage.ghostAxlePaths[0]![0]!
    const active = linkage.axlePath[0]!
    expect(Math.hypot(ghost.x - active.x, ghost.y - active.y)).toBeGreaterThan(1)

    const points = trailPoints()
    const viewport = fitViewport(
      bikeBounds(points),
      { width: 1000, height: 600, dpr: 1 },
      {
        padding: 40,
      },
    )
    const ctx = recordingContext()
    draw(ctx.context, points, viewport, linkage)
    const [a, b] = linkage.ghostAxlePaths[0]!
    expect(ctx.hasStrokedSegment(toScreen(viewport, a!), toScreen(viewport, b!))).toBe(true)
  })

  it('ghosts nothing above the chip cap, but still highlights chip-moved pivots', () => {
    const linkage = linkageFor(overCap())
    expect(linkage.ghostAxlePaths).toEqual([])
    expect(linkage.chipPivots).toHaveLength(1)
  })

  it('highlights only the pivots a chip moves: the trail bike’s shock frame eye', () => {
    const linkage = linkageFor(GENERIC_TRAIL_SUSPENSION)
    // The shock's body eye is the frame mount the chip moves.
    expect(linkage.chipPivots).toEqual([linkage.shock[0]])
    expect(linkage.pivots).not.toContainEqual(linkage.shock[0])
  })

  it('a linkage without chips ghosts and highlights nothing', () => {
    const linkage = linkageFor({ ...GENERIC_TRAIL_SUSPENSION, chips: undefined })
    expect(linkage.ghostAxlePaths).toEqual([])
    expect(linkage.chipPivots).toEqual([])
  })
})

describe('draw: the chain on the live pose', () => {
  const geometry = { ...GENERIC_TRAIL, fork: { ...GENERIC_TRAIL.fork, travel: 150 } }

  it('runs from the bottom of the chainring to the bottom of the chosen cog, in the stance', () => {
    const workingCopy = initWorkingCopy(geometry, GENERIC_TRAIL_SUSPENSION)
    const pose = livePose(workingCopy, { front: 0, rear: 30 }, 52)
    if (!pose?.linkage) throw new Error('no linkage')
    const { chain } = pose.linkage
    const { bb, rearAxle } = pose.points
    const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

    expect(distance(chain[0]!, bb)).toBeCloseTo(sprocketRadius(32), 6)
    expect(distance(chain.at(-1)!, rearAxle)).toBeCloseTo(sprocketRadius(52), 6)
    expect(chain.some((p) => p.y > bb.y + sprocketRadius(32) - 1)).toBe(true)
  })

  it('defaults to the middle cog', () => {
    const pose = livePose(initWorkingCopy(geometry, GENERIC_TRAIL_SUSPENSION), {
      front: 0,
      rear: 0,
    })
    const { chain } = pose!.linkage!
    const { rearAxle } = pose!.points
    expect(Math.hypot(chain.at(-1)!.x - rearAxle.x, chain.at(-1)!.y - rearAxle.y)).toBeCloseTo(
      sprocketRadius(24),
      6,
    )
  })
})
