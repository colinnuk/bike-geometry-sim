import { GENERIC_TRAIL, GENERIC_TRAIL_SUSPENSION } from '../test/genericTrail'
import { livePose, travelEnvelope } from '../app/appState'
import { initWorkingCopy } from '../editing/workingCopy'
import { solve, type BikePoints, type Point } from '../geometry/solve'
import { recordingContext } from '../test/recordingContext'
import type { ChainWrap, InstantCentre } from '../suspension/kinematics'
import { draw, type LinkageDrawing } from './draw'
import { bikeBounds, fitViewport, toScreen, type Viewport } from './viewport'
import {
  EDGE_INSET,
  armLength,
  VIRTUAL_PIVOT_COLOUR,
  CHAIN_LINE_COLOUR,
  chainTensionLine,
  clipLine,
  clipSegment,
  icOnScreen,
  icPathRuns,
  rayExit,
  type VirtualPivotDrawing,
} from './virtualPivot'

const RECT = { minX: 0, minY: 0, maxX: 100, maxY: 50 }

describe('clipping', () => {
  it('keeps a segment inside the rect whole, cuts one crossing it, and drops one outside', () => {
    expect(clipSegment({ x: 10, y: 10 }, { x: 20, y: 30 }, RECT)).toEqual([
      { x: 10, y: 10 },
      { x: 20, y: 30 },
    ])
    expect(clipSegment({ x: -50, y: 25 }, { x: 150, y: 25 }, RECT)).toEqual([
      { x: 0, y: 25 },
      { x: 100, y: 25 },
    ])
    expect(clipSegment({ x: -50, y: 60 }, { x: 150, y: 60 }, RECT)).toBeNull()
  })

  it('clips a segment to a far-away point without huge coordinates', () => {
    const part = clipSegment({ x: 50, y: 25 }, { x: 5e9, y: 25 }, RECT)
    expect(part).toEqual([
      { x: 50, y: 25 },
      { x: 100, y: 25 },
    ])
  })

  it('clips an infinite line to where it crosses the rect, either way along it', () => {
    const [a, b] = clipLine({ x: 50, y: 25 }, { x: 1, y: 1 }, RECT)!
    expect(a.x).toBeCloseTo(25, 9)
    expect(a.y).toBeCloseTo(0, 9)
    expect(b.x).toBeCloseTo(75, 9)
    expect(b.y).toBeCloseTo(50, 9)
    expect(clipLine({ x: 50, y: 200 }, { x: 1, y: 0 }, RECT)).toBeNull()
    expect(clipLine({ x: 50, y: 25 }, { x: 0, y: 0 }, RECT)).toBeNull()
  })

  it('finds where a ray from inside leaves the rect, and nothing from outside', () => {
    expect(rayExit({ x: 50, y: 25 }, { x: 0, y: -3 }, RECT)).toEqual({ x: 50, y: 0 })
    expect(rayExit({ x: 50, y: 25 }, { x: -1, y: 0 }, RECT)).toEqual({ x: 0, y: 25 })
    expect(rayExit({ x: 500, y: 25 }, { x: -1, y: 0 }, RECT)).toBeNull()
  })
})

describe('armLength', () => {
  const axle = { x: 0, y: 0 }
  it('gives metres to 0.1 m, kilometres past 1 km, and ∞ at infinity', () => {
    expect(armLength({ kind: 'point', x: 3000, y: 4000 }, axle)).toBe('5.0 m')
    expect(armLength({ kind: 'point', x: 2_596_469, y: 0 }, axle)).toBe('2.6 km')
    expect(armLength({ kind: 'infinite', direction: { x: 1, y: 0 } }, axle)).toBe('∞')
  })
})

describe('icPathRuns', () => {
  const axle = { x: 0, y: 0 }
  const at = (x: number, y: number): InstantCentre => ({ kind: 'point', x, y })

  it('keeps a finite path as one run', () => {
    const runs = icPathRuns(
      [at(100, 0), at(200, 10), at(300, 20)].map((centre) => ({ centre, axle })),
    )
    expect(runs).toEqual([
      [
        { x: 100, y: 0 },
        { x: 200, y: 10 },
        { x: 300, y: 20 },
      ],
    ])
  })

  it('splits where the IC goes off one end of the axle line and comes back from the other', () => {
    const runs = icPathRuns(
      [at(1000, 0), at(1e6, 10), at(-1e6, -10), at(-1000, 0)].map((centre) => ({ centre, axle })),
    )
    expect(runs).toHaveLength(2)
    expect(runs[0]!.at(-1)).toEqual({ x: 1e6, y: 10 })
    expect(runs[1]![0]).toEqual({ x: -1e6, y: -10 })
  })

  it('splits at a sample at infinity or with no IC, dropping it', () => {
    const infinite: InstantCentre = { kind: 'infinite', direction: { x: 1, y: 0 } }
    const runs = icPathRuns(
      [at(100, 0), infinite, at(110, 0), null, at(120, 0)].map((centre) => ({ centre, axle })),
    )
    expect(runs).toEqual([[{ x: 100, y: 0 }], [{ x: 110, y: 0 }], [{ x: 120, y: 0 }]])
  })
})

describe('chainTensionLine', () => {
  it('runs from where the chain leaves the sprocket before the cog to where it meets the cog', () => {
    const ring: ChainWrap = {
      centre: { x: 0, y: 0 },
      radius: 50,
      from: { x: 0, y: -50 },
      sweep: -Math.PI / 2,
    }
    const cog: ChainWrap = {
      centre: { x: -400, y: 0 },
      radius: 20,
      from: { x: -400, y: 20 },
      sweep: 1,
    }
    const [a, b] = chainTensionLine([ring, cog])!
    // From the bottom, a quarter turn clockwise brings it to the back of the ring.
    expect(a.x).toBeCloseTo(-50, 9)
    expect(a.y).toBeCloseTo(0, 9)
    expect(b).toEqual(cog.from)
    expect(chainTensionLine([ring])).toBeNull()
  })
})

describe('icOnScreen', () => {
  const viewport: Viewport = {
    cssWidth: 800,
    cssHeight: 500,
    dpr: 1,
    scale: 0.5,
    offsetX: 100,
    offsetY: 450,
  }
  const axle = { x: 200, y: 300 }

  it('marks an IC on the canvas where it is', () => {
    const centre: InstantCentre = { kind: 'point', x: 600, y: 400 }
    expect(icOnScreen(centre, axle, viewport)).toEqual({
      marker: toScreen(viewport, centre),
      arrows: [],
    })
  })

  it('points an arrow at the edge toward an IC off the canvas, along the axle line', () => {
    const centre: InstantCentre = { kind: 'point', x: 50_000, y: 300 }
    const { marker, arrows } = icOnScreen(centre, axle, viewport)
    expect(marker).toBeNull()
    expect(arrows).toHaveLength(1)
    expect(arrows[0]!.tip.x).toBeCloseTo(800 - EDGE_INSET, 9)
    expect(arrows[0]!.tip.y).toBeCloseTo(toScreen(viewport, axle).y, 9)
  })

  it('points arrows both ways along the axle line for an IC at infinity', () => {
    const centre: InstantCentre = { kind: 'infinite', direction: { x: 0, y: 1 } }
    const { marker, arrows } = icOnScreen(centre, axle, viewport)
    expect(marker).toBeNull()
    expect(arrows.map((a) => a.tip.y).sort((p, q) => p - q)).toEqual([EDGE_INSET, 500 - EDGE_INSET])
  })
})

function trailPoints(): BikePoints {
  const result = solve(GENERIC_TRAIL)
  if (!result.ok) throw new Error(result.error.message)
  return result.points
}

describe('draw: the virtual pivot', () => {
  const points = trailPoints()
  const viewport = fitViewport(
    bikeBounds(points),
    { width: 1000, height: 600, dpr: 1 },
    { padding: 40 },
  )
  const s = (p: Point) => toScreen(viewport, p)
  const ring: ChainWrap = {
    centre: points.bb,
    radius: 60,
    from: { x: points.bb.x, y: points.bb.y - 60 },
    sweep: -Math.PI / 2,
  }
  const cog: ChainWrap = {
    centre: points.rearAxle,
    radius: 40,
    from: { x: points.rearAxle.x, y: points.rearAxle.y + 40 },
    sweep: Math.PI,
  }
  const pivotAt = (centre: InstantCentre | null, path: Point[][] = []): VirtualPivotDrawing => ({
    centre,
    axle: points.rearAxle,
    path,
  })
  const linkageWith = (virtualPivot: VirtualPivotDrawing): LinkageDrawing => ({
    frame: [],
    bodies: [],
    outlines: { frame: [], bodies: [] },
    pivots: [],
    chipPivots: [],
    shock: {
      bodyEye: points.bb,
      shaftEye: points.seatTubeTop,
      bodyLength: 100,
      eyeToEye: 210,
      stroke: 55,
      spring: 'coil',
    },
    axlePath: [],
    ghostAxlePaths: [],
    chain: [ring, cog],
    primaryChain: [],
    virtualPivot,
  })
  const render = (pivot: VirtualPivotDrawing, show = true) => {
    const ctx = recordingContext()
    draw(ctx.context, points, viewport, linkageWith(pivot), { virtualPivot: show })
    return ctx
  }
  const icCentre = { kind: 'point', x: points.bb.x - 50, y: points.bb.y + 120 } as const

  it('marks the IC with a filled dot in its colour, only when asked to', () => {
    const shown = render(pivotAt(icCentre))
    const at = s(icCentre)
    const markers = shown.filledArcs().filter((a) => a.full && a.x === at.x && a.y === at.y)
    expect(markers).toHaveLength(1)

    const hidden = render(pivotAt(icCentre), false)
    expect(hidden.filledArcs().some((a) => a.x === at.x && a.y === at.y)).toBe(false)
    expect(hidden.calls.some((c) => c.name === 'setLineDash')).toBe(false)
  })

  it('traces the IC’s path over the travel, each run on its own', () => {
    const run1 = [
      { x: 0, y: 400 },
      { x: 100, y: 450 },
    ]
    const run2 = [
      { x: 300, y: 300 },
      { x: 400, y: 320 },
    ]
    const ctx = render(pivotAt(icCentre, [run1, run2]))
    expect(ctx.hasStrokedSegment(s(run1[0]!), s(run1[1]!))).toBe(true)
    expect(ctx.hasStrokedSegment(s(run2[0]!), s(run2[1]!))).toBe(true)
    // Nothing joins the end of one run to the start of the next.
    expect(ctx.hasStrokedSegment(s(run1[1]!), s(run2[0]!))).toBe(false)
  })

  it('draws the axle-to-IC line and the chain line dashed, right across the canvas', () => {
    const ctx = render(pivotAt(icCentre))
    const lines = ctx
      .strokedPaths()
      .filter((p) => p.style === VIRTUAL_PIVOT_COLOUR || p.style === CHAIN_LINE_COLOUR)
    const axleLine = lines.find((p) => p.style === VIRTUAL_PIVOT_COLOUR && p.segments.length === 1)!
    const chainLine = lines.find((p) => p.style === CHAIN_LINE_COLOUR)!
    const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
    const minus = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y })
    // The axle line passes through the axle and the IC…
    const [p, q] = axleLine.segments[0]!
    expect(cross(minus(q, p), minus(s(points.rearAxle), p))).toBeCloseTo(0, 3)
    expect(cross(minus(q, p), minus(s(icCentre), p))).toBeCloseTo(0, 3)
    // …and the chain line through both ends of the tension run.
    const [a, b] = chainTensionLine([ring, cog])!.map(s) as [Point, Point]
    const [c, d] = chainLine.segments[0]!
    expect(cross(minus(d, c), minus(a, c))).toBeCloseTo(0, 3)
    expect(cross(minus(d, c), minus(b, c))).toBeCloseTo(0, 3)
    for (const [from, to] of [axleLine, chainLine].flatMap((l) => l.segments)) {
      for (const end of [from, to]) {
        expect(end.x).toBeGreaterThanOrEqual(-10 - 1e-9)
        expect(end.x).toBeLessThanOrEqual(1010 + 1e-9)
      }
    }
    expect(
      ctx.calls.some(
        (c) => c.name === 'setLineDash' && (c.args[0] as unknown as number[]).length > 0,
      ),
    ).toBe(true)
  })

  it('shows a far IC as an arrow at the edge with its distance, and keeps every coordinate near the canvas', () => {
    const far = {
      kind: 'point',
      x: points.rearAxle.x + 80_000,
      y: points.rearAxle.y + 2_000,
    } as const
    const ctx = render(pivotAt(far, [[points.rearAxle, far]]))
    expect(ctx.filledArcs().some((a) => a.x === s(far).x)).toBe(false)
    const label = ctx.calls.find((c) => c.name === 'fillText')
    expect(label?.args[0]).toBe('IC 80.0 m')
    for (const path of ctx.strokedPaths()) {
      for (const [a, b] of path.segments) {
        for (const p of [a, b]) {
          expect(Math.abs(p.x)).toBeLessThan(5000)
          expect(Math.abs(p.y)).toBeLessThan(5000)
        }
      }
    }
  })

  it('shows an IC at infinity as arrows off both ends of the axle line', () => {
    const ctx = render(pivotAt({ kind: 'infinite', direction: { x: 0.2, y: 1 } }))
    const labels = ctx.calls.filter((c) => c.name === 'fillText').map((c) => c.args[0])
    expect(labels).toEqual(['IC ∞', 'IC ∞'])
  })
})

describe('the virtual pivot on the live pose', () => {
  const workingCopy = initWorkingCopy(GENERIC_TRAIL, GENERIC_TRAIL_SUSPENSION)
  const sweep = workingCopy.sweep!

  it('puts the IC in the stance at the drawn stroke, exactly at a sample', () => {
    const sample = sweep.samples[20]!
    const pose = livePose(workingCopy, { front: 0, rear: sample.stroke })!
    const pivot = pose.linkage!.virtualPivot!
    const ic = sample.instantCentres.axle
    if (ic?.kind !== 'point') throw new Error('expected a finite IC')
    expect(pivot.centre?.kind).toBe('point')
    const expected = pose.stance!.toStance(ic)
    const centre = pivot.centre as { x: number; y: number }
    expect(centre.x).toBeCloseTo(expected.x, 6)
    expect(centre.y).toBeCloseTo(expected.y, 6)
    expect(pivot.axle).toEqual(pose.points.rearAxle)
  })

  it('traces the IC over every sample of the travel, following the frame’s stance', () => {
    const top = livePose(workingCopy, { front: 0, rear: 0 })!
    const deep = livePose(workingCopy, { front: 0, rear: 40 })!
    const finite = sweep.samples.filter((s) => s.instantCentres.axle?.kind === 'point').length
    expect(top.linkage!.virtualPivot!.path.flat()).toHaveLength(finite)
    // Same frame-relative path, drawn where the frame now sits.
    const first = sweep.samples[0]!.instantCentres.axle as { x: number; y: number }
    expect(deep.linkage!.virtualPivot!.path[0]![0]).toEqual(deep.stance!.toStance(first))
  })

  it('leaves the viewport’s fit alone: the envelope traces no IC', () => {
    const { traces } = travelEnvelope(workingCopy)
    const key = (p: Point) => `${p.x.toFixed(6)},${p.y.toFixed(6)}`
    const traced = new Set(traces.flat().map(key))
    for (const rear of [0, 40]) {
      const pivot = livePose(workingCopy, { front: 0, rear })!.linkage!.virtualPivot!
      for (const p of pivot.path.flat()) expect(traced.has(key(p))).toBe(false)
    }
  })
})
