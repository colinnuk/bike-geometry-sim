import { GENERIC_TRAIL, GENERIC_TRAIL_SUSPENSION } from '../test/genericTrail'
import { JACKSHAFT_GEOMETRY, jackshaftSuspension } from '../test/jackshaft'
import { livePose } from '../app/appState'
import { initWorkingCopy } from '../editing/workingCopy'
import { solve, type BikePoints, type Point } from '../geometry/solve'
import type { Suspension } from '../library/bikeSchema'
import {
  CHIP_PIVOT_COLOUR,
  draw,
  forkParts,
  shockBodyLength,
  type ForkParts,
  type LinkageDrawing,
} from './draw'
import { bikeBounds, fitViewport, toScreen } from './viewport'
import { cockpitParts, shockParts } from './parts'
import { recordingContext } from '../test/recordingContext'
import { sprocketRadius, type ChainWrap } from '../suspension/kinematics'

const FIT = { padding: 40 }

/** Where a chain wrap leaves its sprocket. */
function wrapEnd(w: ChainWrap): Point {
  const angle = Math.atan2(w.from.y - w.centre.y, w.from.x - w.centre.x) + w.sweep
  return { x: w.centre.x + w.radius * Math.cos(angle), y: w.centre.y + w.radius * Math.sin(angle) }
}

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

  /** z of a × b: 0 when parallel. */
  const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
  const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
  const minus = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

  it('draws a rigid fork in line with the head tube, offset only at the axle', () => {
    const { points: p, ctx, s } = setup()
    const fork = forkParts(p)
    const headTube = minus(p.headTubeBottom, p.headTubeTop)

    expect(fork.stanchions).toBeNull()
    // The blades run on down the steering axis from the crown…
    const [legTop, foot] = fork.lowers
    expect(legTop).toEqual(p.crown)
    expect(cross(minus(foot, p.headTubeTop), headTube)).toBeCloseTo(0, 6)
    // …and the dropout runs square to it, out by the offset, to the axle.
    expect(fork.dropout).toEqual([foot, p.frontAxle])
    expect(dot(minus(p.frontAxle, foot), headTube)).toBeCloseTo(0, 6)
    expect(distance(foot, p.frontAxle)).toBeCloseTo(GENERIC_TRAIL.fork.offset, 6)

    expect(ctx.hasStrokedSegment(s(p.headTubeBottom), s(p.crown))).toBe(true)
    expect(ctx.hasStrokedSegment(s(p.crown), s(foot))).toBe(true)
    expect(ctx.hasStrokedSegment(s(foot), s(p.frontAxle))).toBe(true)
  })

  describe('a suspension fork', () => {
    const geometry = { ...GENERIC_TRAIL, fork: { ...GENERIC_TRAIL.fork, travel: 150 } }
    const at = (forkCompression: number) => {
      const result = solve(geometry, { forkCompression })
      if (!result.ok) throw new Error(result.error.message)
      return result.points
    }

    it('slides the lowers up the stanchions by the compression', () => {
      const [top, mid, bottom] = [at(0), at(100), at(150)].map(forkParts)
      const lowers = (f: ForkParts) => distance(f.lowers[0], f.lowers[1])
      const exposed = (f: ForkParts) => distance(f.stanchions![0], f.stanchions![1])

      // The lowers keep their length and ride with the axle…
      expect(lowers(mid!)).toBeCloseTo(lowers(top!), 6)
      expect(mid!.dropout[1]).toEqual(at(100).frontAxle)
      expect(mid!.dropout[0]).toEqual(mid!.lowers[1])
      // …so the stanchion showing above them shrinks by the compression,
      expect(exposed(top!) - exposed(mid!)).toBeCloseTo(100, 6)
      // and some still shows at full travel.
      expect(exposed(bottom!)).toBeGreaterThan(10)
      // The stanchions run from the crown down to the top of the lowers.
      expect(top!.stanchions![0]).toEqual(at(0).crown)
      expect(top!.stanchions![1]).toEqual(top!.lowers[0])
    })

    it('draws the lowers where they sit, wider than the stanchions', () => {
      for (const compression of [0, 120]) {
        const p = at(compression)
        const viewport = fitViewport(bikeBounds(p), { width: 1000, height: 600, dpr: 1 }, FIT)
        const ctx = recordingContext()
        draw(ctx.context, p, viewport)
        const s = (q: Point) => toScreen(viewport, q)
        const { stanchions, lowers } = forkParts(p)

        expect(ctx.hasStrokedSegment(s(lowers[0]), s(lowers[1]))).toBe(true)
        expect(ctx.hasStrokedSegment(s(stanchions![0]), s(stanchions![1]))).toBe(true)
        expect(ctx.strokeWidthOf(s(lowers[0]), s(lowers[1]))!).toBeGreaterThan(
          ctx.strokeWidthOf(s(stanchions![0]), s(stanchions![1]))!,
        )
      }
    })

    it('draws a hardtail with no rear linkage: the fixed stays as tubes', () => {
      const p = at(40)
      const viewport = fitViewport(bikeBounds(p), { width: 1000, height: 600, dpr: 1 }, FIT)
      const ctx = recordingContext()
      draw(ctx.context, p, viewport)
      const s = (q: Point) => toScreen(viewport, q)

      expect(ctx.filledArcs().every((a) => a.full)).toBe(true)
      expect(ctx.strokedArcs().every((a) => a.full)).toBe(true)
      expect(ctx.hasStrokedSegment(s(p.rearAxle), s(p.bb))).toBe(true)
      expect(ctx.hasStrokedSegment(s(p.rearAxle), s(p.seatTubeTop))).toBe(true)
    })
  })

  it('strokes a horizontal ground line across the canvas at y = 0', () => {
    const { ctx, viewport } = setup()

    expect(
      ctx.hasStrokedSegment({ x: 0, y: viewport.offsetY }, { x: 1000, y: viewport.offsetY }),
    ).toBe(true)
  })

  it('draws each tyre as a band as thick as the tyre is wide, inside the wheel’s outer radius', () => {
    const { points: p, ctx, s, viewport } = setup()

    for (const [axle, radius, tyreWidth] of [
      [p.rearAxle, p.rearRadius, GENERIC_TRAIL.wheels.rear.tyreWidth],
      [p.frontAxle, p.frontRadius, GENERIC_TRAIL.wheels.front.tyreWidth],
    ] as const) {
      const band = ctx
        .strokedPaths()
        .find(
          (path) =>
            path.arcs.length === 1 &&
            path.arcs[0]!.full &&
            Math.abs(path.arcs[0]!.x - s(axle).x) < 1e-6 &&
            Math.abs(path.arcs[0]!.y - s(axle).y) < 1e-6 &&
            Math.abs(path.lineWidth - tyreWidth * viewport.scale) < 1e-6,
        )
      expect(band).toBeDefined()
      // Its outer edge is the wheel's outer radius, so it sits on the ground.
      expect(band!.arcs[0]!.radius + band!.lineWidth / 2).toBeCloseTo(radius * viewport.scale, 6)
    }
  })

  it('draws a rim ring inside each tyre and a filled hub at each axle', () => {
    const { points: p, ctx, s, viewport } = setup()

    for (const [axle, radius, tyreWidth] of [
      [p.rearAxle, p.rearRadius, GENERIC_TRAIL.wheels.rear.tyreWidth],
      [p.frontAxle, p.frontRadius, GENERIC_TRAIL.wheels.front.tyreWidth],
    ] as const) {
      const centred = (a: { x: number; y: number }) =>
        Math.abs(a.x - s(axle).x) < 1e-6 && Math.abs(a.y - s(axle).y) < 1e-6
      const rimEdge = (radius - tyreWidth) * viewport.scale
      const rings = ctx.strokedArcs().filter((a) => centred(a) && a.radius < rimEdge)
      expect(rings.length).toBeGreaterThan(0)
      const hubs = ctx.filledArcs().filter((a) => centred(a) && a.full)
      expect(hubs.length).toBeGreaterThan(0)
      expect(hubs[0]!.radius).toBeLessThan(rings[0]!.radius / 4)
    }
  })

  it('draws a seatpost up the seat tube’s line, a saddle on it, and a stem and riser bar on the head tube', () => {
    const { points: p, ctx, s } = setup()
    const cockpit = cockpitParts(p)
    const seatLine = minus(p.seatTubeTop, p.bb)

    // The post leaves the seat tube top on the seat tube's own line, upwards.
    expect(cockpit.seatpost.from).toEqual(p.seatTubeTop)
    expect(cross(minus(cockpit.seatpost.to, p.bb), seatLine)).toBeCloseTo(0, 6)
    expect(cockpit.seatpost.to.y).toBeGreaterThan(p.seatTubeTop.y + 100)
    // The saddle sits above the post top; the bar above the head tube.
    for (const end of [cockpit.saddle.from, cockpit.saddle.to]) {
      expect(end.y).toBeGreaterThan(cockpit.seatpost.to.y)
    }
    expect(cockpit.steerer.from).toEqual(p.headTubeTop)
    expect(cockpit.stem.to.x).toBeGreaterThan(cockpit.stem.from.x)
    expect(cockpit.bar.to.y).toBeGreaterThan(cockpit.bar.from.y)

    for (const part of [
      cockpit.seatpost,
      cockpit.saddle,
      cockpit.steerer,
      cockpit.stem,
      cockpit.bar,
    ]) {
      expect(ctx.hasStrokedSegment(s(part.from), s(part.to))).toBe(true)
    }
  })

  it('applies the device pixel ratio as the backing transform and clears first', () => {
    const { ctx } = setup(2)

    expect(ctx.calls[0]).toEqual({ name: 'setTransform', args: [2, 0, 0, 2, 0, 0] })
    expect(ctx.calls.some((c) => c.name === 'clearRect')).toBe(true)
  })

  it('draws no linkage for a rigid bike: no chain, plates or pivots, only the wheels’ circles', () => {
    const { ctx } = setup()

    // Two tyre bands, two rim rings and two hubs: whole circles only.
    expect(ctx.strokedArcs()).toHaveLength(4)
    expect(ctx.filledArcs()).toHaveLength(2)
    expect(ctx.strokedArcs().every((a) => a.full)).toBe(true)
    expect(ctx.calls.some((c) => c.name === 'fill' && c.args[0] === 'evenodd')).toBe(false)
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
      frame: [main, frameEye],
      bodies: [[main, points.rearAxle, eye]],
      pivots: [main, eye],
      chipPivots: [frameEye],
      outlines: { frame: [], bodies: [] },
      shock: {
        bodyEye: frameEye,
        shaftEye: eye,
        bodyLength: 120,
        eyeToEye: 210,
        stroke: 55,
        spring: 'coil',
      },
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
      // Over the top of a 65 mm ring and a 20 mm cog, both a half turn.
      chain: [
        {
          centre: points.bb,
          radius: 65,
          from: { x: points.bb.x, y: points.bb.y - 65 },
          sweep: Math.PI,
        },
        {
          centre: points.rearAxle,
          radius: 20,
          from: { x: points.rearAxle.x, y: points.rearAxle.y + 20 },
          sweep: Math.PI,
        },
      ],
      primaryChain: [],
    }
    const viewport = fitViewport(
      bikeBounds(points),
      { width: 1000, height: 600, dpr: 1 },
      { padding: 40 },
    )
    const ctx = recordingContext()
    draw(ctx.context, points, viewport, linkage)
    const s = (p: Point) => toScreen(viewport, p)
    return { points, linkage, ctx, s, viewport }
  }

  it('draws each body as a rounded tube through its points, filling plates of 3+ points', () => {
    const { points: p, ctx, s } = setupLinkage()
    const main = { x: -60, y: 390 }
    const eye = { x: -40, y: 500 }
    const frameEye = { x: 150, y: 500 }

    expect(ctx.hasStrokedSegment(s(main), s(frameEye))).toBe(true)
    expect(ctx.hasFilledSegment(s(main), s(frameEye))).toBe(false)
    for (const [a, b] of [
      [main, p.rearAxle],
      [p.rearAxle, eye],
      [eye, main],
    ] as const) {
      expect(ctx.hasStrokedSegment(s(a), s(b))).toBe(true)
      expect(ctx.hasFilledSegment(s(a), s(b))).toBe(true)
    }
  })

  it('draws the shock as a fixed-length body from the body eye and a thinner stanchion on to the shaft eye', () => {
    const { linkage, ctx, s } = setupLinkage()
    const { bodyEye, shaftEye } = linkage.shock
    // Body eye (150, 500) to shaft eye (−40, 500): the body runs 120 mm rearwards.
    const bodyEnd = { x: 30, y: 500 }

    expect(ctx.hasStrokedSegment(s(bodyEye), s(bodyEnd))).toBe(true)
    expect(ctx.hasStrokedSegment(s(bodyEnd), s(shaftEye))).toBe(true)
    expect(ctx.strokeWidthOf(s(bodyEnd), s(shaftEye))!).toBeLessThan(
      ctx.strokeWidthOf(s(bodyEye), s(bodyEnd))!,
    )
  })

  it('strokes the axle path as a polyline', () => {
    const { linkage, ctx, s } = setupLinkage()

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

  it('strokes the chain as arcs round the sprockets joined by tangent segments, closed back to the chainring', () => {
    const { points: p, linkage, ctx, s, viewport } = setupLinkage()
    const [ring, cog] = linkage.chain

    for (const wrap of [ring!, cog!]) {
      const centre = s(wrap.centre)
      expect(
        ctx
          .strokedArcs()
          .some(
            (a) =>
              Math.abs(a.x - centre.x) < 1e-6 &&
              Math.abs(a.y - centre.y) < 1e-6 &&
              Math.abs(a.radius - wrap.radius * viewport.scale) < 1e-6,
          ),
      ).toBe(true)
    }
    // Leaves the top of the ring for the top of the cog…
    expect(ctx.hasStrokedSegment(s({ x: p.bb.x, y: p.bb.y + 65 }), s(cog!.from))).toBe(true)
    // …and returns from the bottom of the cog to the bottom of the ring.
    expect(ctx.hasStrokedSegment(s({ x: p.rearAxle.x, y: p.rearAxle.y - 20 }), s(ring!.from))).toBe(
      true,
    )
  })

  it('strokes a jackshaft’s primary chain as well as the main chain, each closed on itself', () => {
    const { points: p, linkage } = setupLinkage()
    // A 40 mm input sprocket 150 mm above and 40 mm behind the BB; the main
    // chain now leaves a 30 mm output sprocket on the same shaft.
    const shaft = { x: p.bb.x - 40, y: p.bb.y + 150 }
    const primaryChain = [
      { centre: p.bb, radius: 65, from: { x: p.bb.x, y: p.bb.y - 65 }, sweep: Math.PI },
      { centre: shaft, radius: 40, from: { x: shaft.x, y: shaft.y + 40 }, sweep: Math.PI },
    ]
    const chain = [
      { centre: shaft, radius: 30, from: { x: shaft.x, y: shaft.y - 30 }, sweep: Math.PI },
      linkage.chain[1]!,
    ]
    const viewport = fitViewport(bikeBounds(p), { width: 1000, height: 600, dpr: 1 }, FIT)
    const s = (q: Point) => toScreen(viewport, q)
    const ctx = recordingContext()
    draw(ctx.context, p, viewport, { ...linkage, chain, primaryChain })

    for (const wrap of [...primaryChain, ...chain]) {
      const centre = s(wrap.centre)
      expect(
        ctx
          .strokedArcs()
          .some(
            (a) =>
              Math.abs(a.x - centre.x) < 1e-6 &&
              Math.abs(a.y - centre.y) < 1e-6 &&
              Math.abs(a.radius - wrap.radius * viewport.scale) < 1e-6,
          ),
      ).toBe(true)
    }
    // The primary returns from the bottom of the input sprocket to the bottom of the ring…
    expect(
      ctx.hasStrokedSegment(s({ x: shaft.x, y: shaft.y - 40 }), s({ x: p.bb.x, y: p.bb.y - 65 })),
    ).toBe(true)
    // …and the main chain from the bottom of the cog to the bottom of the output sprocket.
    expect(
      ctx.hasStrokedSegment(s({ x: p.rearAxle.x, y: p.rearAxle.y - 20 }), s(chain[0]!.from)),
    ).toBe(true)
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
    expect(linkage.chipPivots).toEqual([linkage.shock.bodyEye])
    expect(linkage.pivots).not.toContainEqual(linkage.shock.bodyEye)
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
    const [ring, cog] = chain

    expect(chain).toHaveLength(2)
    expect(ring!.centre.x).toBeCloseTo(bb.x, 6)
    expect(ring!.centre.y).toBeCloseTo(bb.y, 6)
    expect(ring!.radius).toBeCloseTo(sprocketRadius(32), 6)
    expect(cog!.centre).toEqual(rearAxle)
    expect(cog!.radius).toBeCloseTo(sprocketRadius(52), 6)
    // From under the ring, over its top.
    expect(ring!.from.y).toBeLessThan(bb.y)
    expect(ring!.sweep).toBeGreaterThan(Math.PI / 2)
    expect(wrapEnd(cog!).y).toBeLessThan(rearAxle.y)
  })

  it('with a jackshaft, runs the main chain from the output sprocket and the primary from the chainring', () => {
    const suspension = jackshaftSuspension('frame')
    const pose = livePose(
      initWorkingCopy(JACKSHAFT_GEOMETRY, suspension),
      {
        front: 0,
        rear: 40,
      },
      15,
    )
    if (!pose?.linkage || !pose.stance) throw new Error('no linkage')
    const { chain, primaryChain } = pose.linkage
    const { bb, rearAxle } = pose.points
    // The jackshaft is on the frame: the stance maps it as it maps the BB.
    const jackshaft = pose.stance.toStance(suspension.points.jackshaft!)

    expect(primaryChain.map((w) => w.radius)).toEqual([sprocketRadius(30), sprocketRadius(20)])
    expect(primaryChain[0]!.centre.x).toBeCloseTo(bb.x, 6)
    expect(primaryChain[0]!.centre.y).toBeCloseTo(bb.y, 6)
    expect(primaryChain[1]!.centre.x).toBeCloseTo(jackshaft.x, 6)
    expect(primaryChain[1]!.centre.y).toBeCloseTo(jackshaft.y, 6)
    expect(chain.map((w) => w.radius)).toEqual([sprocketRadius(16), sprocketRadius(15)])
    expect(chain[0]!.centre.x).toBeCloseTo(jackshaft.x, 6)
    expect(chain[1]!.centre).toEqual(rearAxle)
  })

  it('without a jackshaft, has no primary chain', () => {
    const pose = livePose(initWorkingCopy(geometry, GENERIC_TRAIL_SUSPENSION), {
      front: 0,
      rear: 0,
    })
    expect(pose!.linkage!.primaryChain).toEqual([])
  })

  it('defaults to the middle cog', () => {
    const pose = livePose(initWorkingCopy(geometry, GENERIC_TRAIL_SUSPENSION), {
      front: 0,
      rear: 0,
    })
    expect(pose!.linkage!.chain.at(-1)!.radius).toBeCloseTo(sprocketRadius(24), 6)
  })
})

describe('draw: the shock on the live pose', () => {
  const geometry = { ...GENERIC_TRAIL, fork: { ...GENERIC_TRAIL.fork, travel: 150 } }

  it('keeps the body length as the shock compresses, short of the shaft eye at full stroke', () => {
    const workingCopy = initWorkingCopy(geometry, GENERIC_TRAIL_SUSPENSION)
    const top = livePose(workingCopy, { front: 0, rear: 0 })!.linkage!.shock
    const bottom = livePose(workingCopy, { front: 0, rear: 55 })!.linkage!.shock

    expect(top.bodyLength).toBe(shockBodyLength({ eyeToEye: 210, stroke: 55 }))
    expect(bottom.bodyLength).toBe(top.bodyLength)
    const apart = Math.hypot(
      bottom.shaftEye.x - bottom.bodyEye.x,
      bottom.shaftEye.y - bottom.bodyEye.y,
    )
    expect(apart).toBeCloseTo(155, 3)
    expect(bottom.bodyLength).toBeLessThan(apart - 10)
    expect(bottom.bodyLength).toBeGreaterThan(apart / 2)
  })
})

describe('draw: shock parts', () => {
  // A 210 × 55 shock lying level: the body eye in front, the shaft eye behind.
  const bodyEye = { x: 150, y: 500 }
  const shockAt = (stroke: number, spring: 'coil' | 'air'): LinkageDrawing['shock'] => ({
    bodyEye,
    shaftEye: { x: bodyEye.x - (210 - stroke), y: 500 },
    bodyLength: shockBodyLength({ eyeToEye: 210, stroke: 55 }),
    eyeToEye: 210,
    stroke: 55,
    spring,
  })

  function drawShock(shock: LinkageDrawing['shock']) {
    const points = trailPoints()
    const viewport = fitViewport(bikeBounds(points), { width: 1000, height: 600, dpr: 1 }, FIT)
    const linkage: LinkageDrawing = {
      frame: [],
      bodies: [],
      outlines: { frame: [], bodies: [] },
      pivots: [],
      chipPivots: [],
      shock,
      axlePath: [],
      ghostAxlePaths: [],
      chain: [],
      primaryChain: [],
    }
    const ctx = recordingContext()
    draw(ctx.context, points, viewport, linkage)
    return { ctx, s: (p: Point) => toScreen(viewport, p) }
  }

  /** Whether every edge of `path` was stroked. */
  const strokedPath = (ctx: ReturnType<typeof recordingContext>, path: Point[]) =>
    path.slice(1).every((p, i) => ctx.hasStrokedSegment(path[i]!, p))

  it('draws a coil whose turns bunch up by the stroke used, between two collars', () => {
    const top = shockParts(shockAt(0, 'coil'))
    const bottom = shockParts(shockAt(40, 'coil'))
    const turns = (top.coil!.path.length - 1) / 2
    // Distance along the shock (x here) between one turn's peaks.
    const spacing = (path: Point[]) => Math.abs(path[2]!.x - path[0]!.x)

    expect(turns).toBeGreaterThanOrEqual(5)
    expect(bottom.coil!.path).toHaveLength(top.coil!.path.length)
    expect(spacing(top.coil!.path) - spacing(bottom.coil!.path)).toBeCloseTo(40 / turns, 6)
    expect(top.coil!.collars).toHaveLength(2)

    for (const stroke of [0, 40]) {
      const { ctx, s } = drawShock(shockAt(stroke, 'coil'))
      const parts = shockParts(shockAt(stroke, 'coil'))
      expect(strokedPath(ctx, parts.coil!.path.map(s))).toBe(true)
      for (const collar of parts.coil!.collars) {
        expect(ctx.hasStrokedSegment(s(collar.from), s(collar.to))).toBe(true)
      }
      expect(ctx.hasStrokedSegment(s(parts.reservoir.from), s(parts.reservoir.to))).toBe(true)
    }
  })

  it('keeps the eyes where they are: the body starts at its eye, the shaft ends at its eye', () => {
    for (const spring of ['coil', 'air'] as const) {
      const parts = shockParts(shockAt(30, spring))
      expect(parts.body.from).toEqual(bodyEye)
      expect(parts.shaft.to).toEqual(shockAt(30, spring).shaftEye)
    }
  })

  it('draws air as a sleeve wider than the body that slides over it, and no coil', () => {
    const top = shockParts(shockAt(0, 'air'))
    const bottom = shockParts(shockAt(40, 'air'))
    const { ctx, s } = drawShock(shockAt(0, 'air'))

    expect(top.coil).toBeNull()
    expect(top.sleeve!.width).toBeGreaterThan(top.body.width)
    expect(ctx.hasStrokedSegment(s(top.sleeve!.from), s(top.sleeve!.to))).toBe(true)
    expect(strokedPath(ctx, shockParts(shockAt(0, 'coil')).coil!.path.map(s))).toBe(false)
    // The sleeve's open end runs 40 mm further up the body.
    expect(top.sleeve!.to.x - bottom.sleeve!.to.x).toBeCloseTo(-40, 6)
    // It overlaps the body at top-out, and stops short of the body eye when bottomed out.
    expect(top.sleeve!.to.x).toBeGreaterThan(top.body.to.x)
    const full = shockParts(shockAt(55, 'air'))
    expect(full.sleeve!.to.x).toBeLessThan(bodyEye.x)
  })
})

describe('draw: silhouettes', () => {
  const square = (x: number, y: number, size: number): Point[] => [
    { x, y },
    { x: x + size, y },
    { x: x + size, y: y + size },
    { x, y: y + size },
  ]
  // A frame outline with a hole, and one link outline.
  const frameOutline = [square(0, 200, 300), square(100, 300, 80)]
  const linkOutline = [
    [
      { x: -300, y: 300 },
      { x: -100, y: 350 },
      { x: -200, y: 420 },
    ],
  ]

  function setupOutlines() {
    const points = trailPoints()
    const viewport = fitViewport(
      bikeBounds(points),
      { width: 1000, height: 600, dpr: 1 },
      { padding: 40 },
    )
    const pivot = { x: -60, y: 390 }
    const linkage: LinkageDrawing = {
      frame: [],
      bodies: [],
      pivots: [pivot],
      chipPivots: [],
      outlines: { frame: [frameOutline], bodies: [linkOutline] },
      shock: {
        bodyEye: { x: 150, y: 500 },
        shaftEye: { x: -40, y: 500 },
        bodyLength: 120,
        eyeToEye: 210,
        stroke: 55,
        spring: 'coil',
      },
      axlePath: [points.rearAxle, { x: points.rearAxle.x + 5, y: points.rearAxle.y + 60 }],
      ghostAxlePaths: [],
      chain: [],
      primaryChain: [],
    }
    const ctx = recordingContext()
    draw(ctx.context, points, viewport, linkage)
    const s = (p: Point) => toScreen(viewport, p)
    return { points, linkage, ctx, s }
  }

  /** The calls of each path filled even-odd, from its beginPath to the fill. */
  function evenOddPaths(ctx: ReturnType<typeof recordingContext>) {
    return ctx.calls.flatMap((call, i) => {
      if (call.name !== 'fill' || call.args[0] !== 'evenodd') return []
      const start = ctx.calls.map((c) => c.name).lastIndexOf('beginPath', i)
      return [{ index: i, calls: ctx.calls.slice(start, i) }]
    })
  }

  const near = (x: unknown, y: unknown, p: Point) =>
    Math.abs(Number(x) - p.x) < 1e-6 && Math.abs(Number(y) - p.y) < 1e-6

  it('fills each outline even-odd as one smooth closed path through its vertices, holes included', () => {
    const { ctx, s } = setupOutlines()
    const paths = evenOddPaths(ctx)

    expect(paths).toHaveLength(2)
    const frame = paths.find((p) => p.calls.filter((c) => c.name === 'moveTo').length === 2)!
    expect(frame).toBeDefined()
    // Every vertex is a curve end, and the path is curves only.
    const ends = frame.calls.filter((c) => c.name === 'bezierCurveTo')
    expect(frame.calls.some((c) => c.name === 'lineTo')).toBe(false)
    expect(ends).toHaveLength(8)
    for (const vertex of frameOutline.flat()) {
      expect(ends.some((c) => near(c.args[4], c.args[5], s(vertex)))).toBe(true)
    }
  })

  it('fills the frame darker than the links, both with a thin edge stroke', () => {
    const { ctx } = setupOutlines()
    const [frame, link] = evenOddPaths(ctx).map(({ index }) => ({
      fill: String(
        ctx.calls
          .slice(0, index)
          .filter((c) => c.name === 'set fillStyle')
          .at(-1)?.args[0],
      ),
      edge: ctx.calls.slice(index).find((c) => c.name === 'stroke'),
    }))
    const luminance = (hex: string) =>
      [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0)

    expect(luminance(frame!.fill)).toBeLessThan(luminance(link!.fill))
    expect(frame!.edge).toBeDefined()
    expect(link!.edge).toBeDefined()
  })

  it('draws pivots and the axle path over the outlines', () => {
    const { linkage, ctx, s } = setupOutlines()
    const lastOutline = evenOddPaths(ctx).at(-1)!.index
    const pivot = s(linkage.pivots[0]!)
    const pivotArc = ctx.calls.findIndex(
      (c) => c.name === 'arc' && near(c.args[0], c.args[1], pivot),
    )
    const axle = s(linkage.axlePath[0]!)
    const axlePath = ctx.calls.findIndex(
      (c) => c.name === 'moveTo' && near(c.args[0], c.args[1], axle),
    )

    expect(pivotArc).toBeGreaterThan(lastOutline)
    expect(axlePath).toBeGreaterThan(lastOutline)
  })

  it('draws no front-triangle tubes when the frame has an outline', () => {
    const { points: p, ctx, s } = setupOutlines()

    expect(ctx.hasStrokedSegment(s(p.bb), s(p.seatTubeTop))).toBe(false)
    expect(ctx.hasStrokedSegment(s(p.bb), s(p.headTubeBottom))).toBe(false)
    expect(ctx.hasStrokedSegment(s(p.headTubeTop), s(p.headTubeBottom))).toBe(false)
  })

  describe('on the live pose', () => {
    const geometry = { ...GENERIC_TRAIL, fork: { ...GENERIC_TRAIL.fork, travel: 150 } }
    const rocker = {
      body: 'rocker',
      path: [
        { a: 'rockerPivot', b: 'shockRockerEye', u: -0.2, v: 0.3 },
        { a: 'rockerPivot', b: 'seatstayPivot', u: 1.1, v: 0.2 },
        { a: 'seatstayPivot', b: 'shockRockerEye', u: 0.5, v: -0.4 },
      ],
    }
    const frame = {
      body: 'frame',
      path: [
        { a: 'bb', b: 'mainPivot', u: 0, v: -0.5 },
        { a: 'headTubeTop', b: 'headTubeBottom', u: 0, v: 0.2 },
        { a: 'headTubeTop', b: 'headTubeBottom', u: 1, v: -0.2 },
      ],
      holes: [
        [
          { a: 'bb', b: 'headTubeTop', u: 0.3, v: 0.02 },
          { a: 'bb', b: 'headTubeTop', u: 0.6, v: 0.02 },
          { a: 'bb', b: 'headTubeTop', u: 0.45, v: 0.08 },
        ],
      ],
    }

    function pose(outlines: Suspension['outlines'], rear = 0) {
      const workingCopy = initWorkingCopy(geometry, { ...GENERIC_TRAIL_SUSPENSION, outlines })
      const result = livePose(workingCopy, { front: 0, rear })
      if (!result?.linkage) throw new Error('no linkage')
      return { points: result.points, linkage: result.linkage }
    }

    it('resolves each outline in the stance, and leaves outlined bodies out of the tubes and plates', () => {
      const { linkage, points } = pose([rocker, frame])

      expect(linkage.outlines.bodies).toHaveLength(1)
      expect(linkage.outlines.frame).toHaveLength(1)
      expect(linkage.outlines.frame[0]).toHaveLength(2)
      // Chainstay and seatstay stay as tubes; the rocker and the frame plate go.
      expect(linkage.bodies).toHaveLength(2)
      expect(linkage.frame).toEqual([])
      // The frame outline's second vertex sits off the stance's head tube top.
      const { headTubeTop, headTubeBottom } = points
      const vertex = linkage.outlines.frame[0]![0]![1]!
      expect(vertex.x).toBeCloseTo(headTubeTop.x - 0.2 * (headTubeBottom.y - headTubeTop.y), 6)
      expect(vertex.y).toBeCloseTo(headTubeTop.y + 0.2 * (headTubeBottom.x - headTubeTop.x), 6)
    })

    it('moves a link outline through the travel, and draws no tube for it', () => {
      const top = pose([rocker]).linkage
      const bottom = pose([rocker], 55).linkage
      const [a] = top.outlines.bodies[0]![0]!
      const [b] = bottom.outlines.bodies[0]![0]!
      expect(Math.hypot(a!.x - b!.x, a!.y - b!.y)).toBeGreaterThan(5)

      const points = trailPoints()
      const viewport = fitViewport(
        bikeBounds(points),
        { width: 1000, height: 600, dpr: 1 },
        { padding: 40 },
      )
      const ctx = recordingContext()
      draw(ctx.context, points, viewport, top)
      const s = (p: Point) => toScreen(viewport, p)
      expect(evenOddPaths(ctx)).toHaveLength(1)
      // The rocker's points are drawn as no tube; the seatstay still is.
      const plain = livePose(initWorkingCopy(geometry, GENERIC_TRAIL_SUSPENSION), {
        front: 0,
        rear: 0,
      })!.linkage!
      const [rockerPivot, seatstayPivot] = plain.bodies[2]!
      const [horstPivot, rearAxle] = plain.bodies[1]!
      expect(ctx.hasStrokedSegment(s(rockerPivot!), s(seatstayPivot!))).toBe(false)
      expect(ctx.hasStrokedSegment(s(horstPivot!), s(rearAxle!))).toBe(true)
    })

    it('carries no outlines for a bike without them', () => {
      expect(pose(undefined).linkage.outlines).toEqual({ frame: [], bodies: [] })
    })
  })
})
