import { GENERIC_TRAIL, GENERIC_TRAIL_SUSPENSION } from '../test/genericTrail'
import { solve, type Geometry, type Point } from '../geometry/solve'
import type { Outline } from '../library/bikeSchema'
import { poseAtStroke, sweepSuspension } from '../suspension/kinematics'
import {
  anchorOutline,
  anchorPolygon,
  outlineAnchors,
  resolveOutline,
  type Landmarks,
} from './outline'

const ROCKER: Outline = {
  body: 'rocker',
  path: [
    { a: 'rockerPivot', b: 'shockRockerEye', u: -0.2, v: 0.3 },
    { a: 'rockerPivot', b: 'seatstayPivot', u: 1.1, v: 0.2 },
    { a: 'seatstayPivot', b: 'shockRockerEye', u: 0.5, v: -0.4 },
    { a: 'shockRockerEye', b: 'rockerPivot', u: -0.15, v: 0.1 },
  ],
  holes: [
    [
      { a: 'rockerPivot', b: 'shockRockerEye', u: 0.3, v: 0.05 },
      { a: 'rockerPivot', b: 'shockRockerEye', u: 0.6, v: 0.05 },
      { a: 'rockerPivot', b: 'shockRockerEye', u: 0.45, v: -0.1 },
    ],
  ],
}

/** The geometry's frame landmarks in the linkage's nominal frame (BB at the origin). */
function landmarks(geometry: Geometry): Landmarks {
  const result = solve(geometry)
  if (!result.ok) throw new Error(result.error.message)
  const { bb, headTubeTop, headTubeBottom, seatTubeTop } = result.points
  const nominal = result.fromStance
  return {
    bb: nominal(bb),
    headTubeTop: nominal(headTubeTop),
    headTubeBottom: nominal(headTubeBottom),
    seatTubeTop: nominal(seatTubeTop),
  }
}

const distance = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y)

describe('resolveOutline', () => {
  it('places a vertex at a + u·(b − a) + v·perp(b − a)', () => {
    const outline: Outline = {
      body: 'rocker',
      path: [
        { a: 'p', b: 'q', u: 0, v: 0 },
        { a: 'p', b: 'q', u: 1, v: 0 },
        { a: 'p', b: 'q', u: 0.5, v: 1 },
      ],
    }
    const [path] = resolveOutline(outline, { p: { x: 10, y: 0 }, q: { x: 10, y: 20 } }, {})
    expect(path).toEqual([
      { x: 10, y: 0 },
      { x: 10, y: 20 },
      // perp of (0, 20) is (−20, 0).
      { x: -10, y: 10 },
    ])
  })

  it('follows rigid motion of its body exactly, holes included', () => {
    const swept = sweepSuspension(GENERIC_TRAIL_SUSPENSION)
    if (!swept.ok) throw new Error(swept.error.message)
    const posed = (stroke: number) => {
      const result = poseAtStroke(GENERIC_TRAIL_SUSPENSION, swept.sweep, stroke)
      if (!result.ok) throw new Error(result.error.message)
      return result.pose.points
    }
    const top = posed(0)
    const bottom = posed(GENERIC_TRAIL_SUSPENSION.shock.stroke)
    const before = resolveOutline(ROCKER, top, {})
    const after = resolveOutline(ROCKER, bottom, {})

    expect(after).toHaveLength(2)
    // The rocker's own rotation about its pivot, applied to the top-out outline.
    const turn = (p: Point) => Math.atan2(p.y - top.rockerPivot!.y, p.x - top.rockerPivot!.x)
    const angle =
      Math.atan2(
        bottom.shockRockerEye!.y - bottom.rockerPivot!.y,
        bottom.shockRockerEye!.x - bottom.rockerPivot!.x,
      ) - turn(top.shockRockerEye!)
    const rigid = (p: Point): Point => {
      const r = distance(p, top.rockerPivot!)
      const t = turn(p) + angle
      return {
        x: bottom.rockerPivot!.x + r * Math.cos(t),
        y: bottom.rockerPivot!.y + r * Math.sin(t),
      }
    }
    expect(angle).not.toBeCloseTo(0, 2)
    // Exact up to the linkage solver's own convergence (well under 1e-4 mm).
    before.forEach((ring, i) =>
      ring.forEach((p, j) => {
        expect(after[i]![j]!.x).toBeCloseTo(rigid(p).x, 4)
        expect(after[i]![j]!.y).toBeCloseTo(rigid(p).y, 4)
      }),
    )
  })

  it('stretches a frame outline with reach and stack, leaving the rear of it in place', () => {
    const outline: Outline = {
      body: 'frame',
      path: [
        { a: 'bb', b: 'mainPivot', u: 0.5, v: -0.5 },
        { a: 'headTubeTop', b: 'headTubeBottom', u: 0, v: 0.2 },
        { a: 'headTubeTop', b: 'headTubeBottom', u: 1, v: -0.2 },
      ],
    }
    const points = GENERIC_TRAIL_SUSPENSION.points
    const edited: Geometry = {
      ...GENERIC_TRAIL,
      frame: { ...GENERIC_TRAIL.frame, reach: GENERIC_TRAIL.frame.reach + 20 },
    }
    const taller: Geometry = {
      ...GENERIC_TRAIL,
      frame: { ...GENERIC_TRAIL.frame, stack: GENERIC_TRAIL.frame.stack + 15 },
    }
    const [base] = resolveOutline(outline, points, landmarks(GENERIC_TRAIL))
    const [longer] = resolveOutline(outline, points, landmarks(edited))
    const [higher] = resolveOutline(outline, points, landmarks(taller))

    expect(longer![0]).toEqual(base![0])
    for (const j of [1, 2]) {
      expect(longer![j]!.x - base![j]!.x).toBeCloseTo(20, 9)
      expect(longer![j]!.y - base![j]!.y).toBeCloseTo(0, 9)
    }
    // The head tube stays the same length, so its top rises by exactly the stack edit.
    expect(higher![1]!.y - base![1]!.y).toBeCloseTo(15, 9)
  })

  it('round-trips through the inverse within 1e-6 mm', () => {
    const marks = landmarks(GENERIC_TRAIL)
    const { points } = GENERIC_TRAIL_SUSPENSION
    const frameAnchors = Object.fromEntries(
      outlineAnchors(GENERIC_TRAIL_SUSPENSION, 'frame').map((name) => [
        name,
        points[name] ?? marks[name as keyof Landmarks],
      ]),
    )
    expect(Object.keys(frameAnchors)).toEqual([
      'mainPivot',
      'rockerPivot',
      'shockFrameEye',
      'bb',
      'headTubeTop',
      'headTubeBottom',
      'seatTubeTop',
    ])
    const polygons: Point[][] = [
      [
        { x: -80, y: 40 },
        { x: 30, y: -40 },
        { x: 430, y: 560 },
        { x: 380, y: 640 },
        { x: -120, y: 420 },
      ],
      [
        { x: 50, y: 200 },
        { x: 150, y: 300 },
        { x: 60, y: 320 },
      ],
    ]

    const outline = anchorOutline('frame', polygons, frameAnchors)
    const resolved = resolveOutline(outline, points, marks)

    expect(outline.holes).toHaveLength(1)
    resolved.forEach((ring, i) =>
      ring.forEach((p, j) => expect(distance(p, polygons[i]![j]!)).toBeLessThan(1e-6)),
    )
  })

  it('anchors each vertex to its nearest pair by default, or to a chosen pair', () => {
    const anchors = { p: { x: 0, y: 0 }, q: { x: 100, y: 0 }, r: { x: 0, y: 100 } }
    const polygon = [
      { x: 10, y: 5 },
      { x: 10, y: 90 },
      { x: 50, y: 50 },
    ]
    const vertices = anchorPolygon(polygon, anchors, [undefined, undefined, ['q', 'r']])

    expect(vertices.map(({ a, b }) => [a, b])).toEqual([
      ['p', 'q'],
      ['r', 'p'],
      ['q', 'r'],
    ])
    expect(vertices[2]).toEqual({ a: 'q', b: 'r', u: 0.5, v: 0 })
  })
})
