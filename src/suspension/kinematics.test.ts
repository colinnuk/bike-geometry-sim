import type { Suspension } from '../library/bikeSchema'
import {
  chipCombinationLabel,
  chipCombinationCount,
  chipCombinations,
  chipMovedPoints,
  defaultChips,
  poseAtStroke,
  resolveChips,
  sweepSuspension,
  withChips,
  type Sweep,
} from './kinematics'

const drivetrain = { chainring: 32, cogs: [10, 52] }

/**
 * Single pivot at the origin. The swingarm carries the axle 400 mm behind the
 * pivot and a shock eye 100 mm above it; the shock runs 200 mm forward to a
 * frame eye. Rotating the swingarm clockwise by θ gives
 *   shock length L² = 40000 − 40000 sinθ + 20000 (1 − cosθ)
 *   axle = (−400 cosθ, 400 sinθ), so wheel travel = 400 sinθ
 *   leverage = dT/ds = L cosθ / (50 cosθ − 25 sinθ)   (4.0 at top-out)
 */
const singlePivot = (): Suspension => ({
  points: {
    pivot: { x: 0, y: 0 },
    axle: { x: -400, y: 0 },
    armEye: { x: 0, y: 100 },
    frameEye: { x: 200, y: 100 },
  },
  bodies: [
    { id: 'frame', points: ['pivot', 'frameEye'] },
    { id: 'swingarm', points: ['pivot', 'axle', 'armEye'] },
  ],
  shock: { bodyEye: 'frameEye', shaftEye: 'armEye', eyeToEye: 200, stroke: 50 },
  rearAxle: 'axle',
  caliperBody: 'swingarm',
  drivetrain,
})

function okSweep(suspension: Suspension): Sweep {
  const result = sweepSuspension(suspension)
  if (!result.ok) throw new Error(result.error.message)
  return result.sweep
}

const thetaOf = (travel: number) => Math.asin(travel / 400)
const closedFormLeverage = (stroke: number, travel: number) => {
  const L = 200 - stroke
  const t = thetaOf(travel)
  return (L * Math.cos(t)) / (50 * Math.cos(t) - 25 * Math.sin(t))
}

/**
 * Four-bar: a lower link (O1–B, driven by the same shock as the single pivot,
 * so its rotation θ follows the same closed form), an upper link O2–C, and a
 * coupler B–C carrying the axle. With `upperRear` at y = 150 it's a
 * parallelogram: the coupler translates with B, so
 *   axle = (−450, 75) + (B(θ) − B0) = (−50 − 400 cosθ, 75 + 400 sinθ)
 * and its instant centre is at infinity, along the links.
 */
const fourBar = (upperRear = { x: -400, y: 150 }): Suspension => ({
  points: {
    o1: { x: 0, y: 0 },
    o2: { x: 0, y: 150 },
    b: { x: -400, y: 0 },
    c: upperRear,
    axle: { x: -450, y: 75 },
    armEye: { x: 0, y: 100 },
    frameEye: { x: 200, y: 100 },
  },
  bodies: [
    { id: 'frame', points: ['o1', 'o2', 'frameEye'] },
    { id: 'lower', points: ['o1', 'b', 'armEye'] },
    { id: 'upper', points: ['o2', 'c'] },
    { id: 'coupler', points: ['b', 'c', 'axle'] },
  ],
  shock: { bodyEye: 'frameEye', shaftEye: 'armEye', eyeToEye: 200, stroke: 50 },
  rearAxle: 'axle',
  caliperBody: 'lower',
  drivetrain,
})

describe('sweepSuspension: four-bar', () => {
  it('moves a parallelogram coupler with the lower link (hand-computed axle path)', () => {
    const { samples } = okSweep(fourBar())
    expect(samples.at(-1)!.wheelTravel).toBeGreaterThan(100)
    for (const s of samples) {
      const t = thetaOf(s.wheelTravel)
      const L2 = 40000 - 40000 * Math.sin(t) + 20000 * (1 - Math.cos(t))
      expect(Math.sqrt(L2)).toBeCloseTo(200 - s.stroke, 5)
      expect(s.rearAxle.x).toBeCloseTo(-50 - 400 * Math.cos(t), 5)
      expect(s.rearAxle.y).toBeCloseTo(75 + 400 * Math.sin(t), 5)
    }
  })

  it("puts a translating coupler's instant centre at infinity, along the links", () => {
    for (const s of okSweep(fourBar()).samples) {
      const ic = s.instantCentres.axle
      expect(ic?.kind).toBe('infinite')
      if (ic?.kind !== 'infinite') return
      const t = thetaOf(s.wheelTravel)
      // Lower link direction (B − O1) is (−cosθ, sinθ).
      expect(ic.direction.x * Math.sin(t) + ic.direction.y * Math.cos(t)).toBeCloseTo(0, 6)
    }
  })

  it('finds the coupler instant centre where the link lines cross', () => {
    // Upper link from (0, 150) to (−400, 100): y = 150 + x / 8, which meets the
    // lower link (y = 0) at x = −1200.
    const top = okSweep(fourBar({ x: -400, y: 100 })).samples[0]!
    expect(top.instantCentres.axle).toEqual({
      kind: 'point',
      x: expect.closeTo(-1200, 4),
      y: expect.closeTo(0, 4),
    })
    // The caliper rides on the lower link, which turns about O1.
    expect(top.instantCentres.caliper).toEqual({
      kind: 'point',
      x: expect.closeTo(0, 6),
      y: expect.closeTo(0, 6),
    })
  })

  it('reports the frame and every body pose, mapping reference points to their positions', () => {
    const suspension = fourBar({ x: -400, y: 100 })
    const last = okSweep(suspension).samples.at(-1)!
    expect(last.poses.frame).toEqual({ angle: 0, dx: 0, dy: 0 })
    for (const [body, point] of [
      ['coupler', 'axle'],
      ['upper', 'c'],
      ['lower', 'armEye'],
    ] as const) {
      const { angle, dx, dy } = last.poses[body]!
      const ref = suspension.points[point]!
      expect(Math.cos(angle) * ref.x - Math.sin(angle) * ref.y + dx).toBeCloseTo(
        last.points[point]!.x,
        6,
      )
      expect(Math.sin(angle) * ref.x + Math.cos(angle) * ref.y + dy).toBeCloseTo(
        last.points[point]!.y,
        6,
      )
    }
    // Rigid links keep their lengths.
    const { o2, c } = last.points
    expect(Math.hypot(c!.x - o2!.x, c!.y - o2!.y)).toBeCloseTo(Math.hypot(400, 50), 6)
  })
})

describe('leverage ratio', () => {
  it('agrees with a finite difference of wheel travel from exact poses', () => {
    const suspension = fourBar({ x: -400, y: 100 })
    const sweep = okSweep(suspension)
    const travelAt = (stroke: number) => {
      const result = poseAtStroke(suspension, sweep, stroke)
      if (!result.ok) throw new Error(result.error.message)
      return result.pose.wheelTravel
    }
    for (const s of sweep.samples.filter((_, i) => i > 0 && i % 10 === 0 && i < 100)) {
      const h = 0.01
      expect(s.leverageRatio).toBeCloseTo(
        (travelAt(s.stroke + h) - travelAt(s.stroke - h)) / (2 * h),
        3,
      )
    }
  })
})

describe('poseAtStroke', () => {
  it('solves exactly between sweep samples', () => {
    const suspension = singlePivot()
    const result = poseAtStroke(suspension, okSweep(suspension), 25.23)
    if (!result.ok) throw new Error(result.error.message)
    const { pose } = result
    const t = thetaOf(pose.wheelTravel)
    expect(Math.sqrt(40000 - 40000 * Math.sin(t) + 20000 * (1 - Math.cos(t)))).toBeCloseTo(
      200 - 25.23,
      6,
    )
    expect(pose.stroke).toBe(25.23)
    expect(pose.rearAxle).toEqual(pose.points.axle)
  })

  it('clamps to the shock stroke', () => {
    const suspension = singlePivot()
    const sweep = okSweep(suspension)
    const over = poseAtStroke(suspension, sweep, 80)
    const under = poseAtStroke(suspension, sweep, -5)
    expect(over.ok && over.pose.wheelTravel).toBeCloseTo(sweep.samples.at(-1)!.wheelTravel, 6)
    expect(under.ok && under.pose.wheelTravel).toBeCloseTo(0, 6)
  })
})

describe('errors', () => {
  it('reports a linkage that cannot reach eye-to-eye, naming the shock and stroke 0', () => {
    const suspension = singlePivot()
    suspension.shock.eyeToEye = 400
    const result = sweepSuspension(suspension)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatchObject({ kind: 'assembly', culprit: 'shock', stroke: 0 })
    expect(result.error.message).toMatch(/does not assemble at stroke 0 mm.*shock/)
  })

  it('reports where a stroke longer than the linkage allows stops assembling', () => {
    // The shock eye circle gets no closer than √(200² + 100²) − 100 ≈ 123.6 mm.
    const suspension = singlePivot()
    suspension.shock.stroke = 110
    const result = sweepSuspension(suspension)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error.stroke).toBeGreaterThan(60)
    expect(result.error.stroke).toBeLessThan(77)
    expect(result.error.message).toContain(`${Number(result.error.stroke.toFixed(1))} mm`)
  })

  it('reports a branch flip, naming the body that jumps', () => {
    // A 3 mm lever turns about 9.6° for the first 0.5 mm of stroke.
    const suspension = singlePivot()
    suspension.points.armEye = { x: 0, y: 3 }
    suspension.points.frameEye = { x: 200, y: 3 }
    suspension.shock.stroke = 2
    const result = sweepSuspension(suspension)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatchObject({ kind: 'branch', culprit: 'swingarm', stroke: 0.5 })
    expect(result.error.message).toMatch(/"swingarm" rotates 9\.6° .* stroke 0\.5 mm/)
  })

  it('reports the wrong mobility', () => {
    const suspension = fourBar()
    suspension.bodies = suspension.bodies.filter((b) => b.id !== 'upper')
    const result = sweepSuspension(suspension)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.error).toMatchObject({ kind: 'mobility', culprit: 'linkage', stroke: 0 })
    expect(result.error.message).toMatch(/2 degrees of freedom.*expected 1/)
  })

  it('never throws on references the schema would reject', () => {
    const suspension = singlePivot()
    suspension.rearAxle = 'ghost'
    const result = sweepSuspension(suspension)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toMatchObject({ kind: 'reference', culprit: 'ghost' })
  })
})

/** The single pivot with a two-position chip on the frame's shock mount. */
const chipped = (): Suspension => ({
  ...singlePivot(),
  chips: [
    {
      id: 'mount',
      label: 'Shock mount',
      default: 'stock',
      positions: [
        { id: 'stock', label: 'Stock', points: {} },
        // 10 mm closer to the swingarm eye, so the shock must push the arm down to fit.
        { id: 'forward', label: 'Forward', points: { frameEye: { x: 190, y: 100 } } },
      ],
    },
    {
      id: 'axle',
      label: 'Axle',
      default: 'short',
      positions: [
        { id: 'short', label: 'Short', points: {} },
        { id: 'long', label: 'Long', points: { axle: { x: -410, y: 0 } } },
      ],
    },
  ],
})

describe('chips', () => {
  it('defaults each chip to its default position', () => {
    expect(defaultChips(chipped())).toEqual({ mount: 'stock', axle: 'short' })
    expect(defaultChips(singlePivot())).toEqual({})
  })

  it('lists every combination of positions, defaults first', () => {
    expect(chipCombinations(chipped())).toEqual([
      { mount: 'stock', axle: 'short' },
      { mount: 'stock', axle: 'long' },
      { mount: 'forward', axle: 'short' },
      { mount: 'forward', axle: 'long' },
    ])
    expect(chipCombinations(singlePivot())).toEqual([{}])
  })

  it('resolves a selection, falling back to defaults for missing or unknown positions', () => {
    expect(resolveChips(chipped(), { axle: 'long', mount: 'gone', extra: 'x' })).toEqual({
      mount: 'stock',
      axle: 'long',
    })
  })

  it('counts combinations as the product of position counts', () => {
    expect(chipCombinationCount(chipped())).toBe(4)
    expect(chipCombinationCount(singlePivot())).toBe(1)
  })

  it('lists the points any chip moves', () => {
    expect(chipMovedPoints(chipped())).toEqual(['axle', 'frameEye'])
    expect(chipMovedPoints(singlePivot())).toEqual([])
  })

  it('names a combination by its chip positions', () => {
    expect(chipCombinationLabel(chipped(), { mount: 'forward', axle: 'short' })).toBe(
      'Shock mount: Forward, Axle: Short',
    )
  })

  it('applies the selected overrides, falling back to the default for unknown positions', () => {
    const suspension = chipped()
    const flipped = withChips(suspension, { mount: 'forward', axle: 'nope' })
    expect(flipped.points.frameEye).toEqual({ x: 190, y: 100 })
    expect(flipped.points.axle).toEqual({ x: -400, y: 0 })
    expect(suspension.points.frameEye).toEqual({ x: 200, y: 100 })
    expect(withChips(suspension, defaultChips(suspension)).points).toEqual(suspension.points)
  })

  it('re-assembles a shock-mount override at eye-to-eye, changing the top-out pose', () => {
    const stock = okSweep(withChips(chipped(), { mount: 'stock' })).samples[0]!
    const top = okSweep(withChips(chipped(), { mount: 'forward' })).samples[0]!
    expect(stock.rearAxle.y).toBeCloseTo(0, 9)
    // The arm rotates down until the eyes are 200 mm apart again.
    const { armEye, frameEye, pivot } = top.points
    expect(Math.hypot(armEye!.x - frameEye!.x, armEye!.y - frameEye!.y)).toBeCloseTo(200, 6)
    expect(frameEye).toEqual({ x: 190, y: 100 })
    expect(top.rearAxle.y).toBeLessThan(-10)
    expect(Math.hypot(top.rearAxle.x - pivot!.x, top.rearAxle.y - pivot!.y)).toBeCloseTo(400, 6)
    // Wheel travel is measured from this combination's own top-out.
    expect(top.wheelTravel).toBe(0)
  })
})

describe('sweepSuspension: single pivot', () => {
  it('drives the shock over the full stroke in steps of at most 0.5 mm', () => {
    const { samples } = okSweep(singlePivot())
    expect(samples[0]!.stroke).toBe(0)
    expect(samples.at(-1)!.stroke).toBe(50)
    expect(samples).toHaveLength(101)
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]!.stroke - samples[i - 1]!.stroke).toBeLessThanOrEqual(0.5 + 1e-12)
    }
  })

  it('moves the axle on an arc about the pivot, matching the shock length', () => {
    for (const s of okSweep(singlePivot()).samples) {
      expect(Math.hypot(s.rearAxle.x, s.rearAxle.y)).toBeCloseTo(400, 6)
      const t = thetaOf(s.wheelTravel)
      const L2 = 40000 - 40000 * Math.sin(t) + 20000 * (1 - Math.cos(t))
      expect(Math.sqrt(L2)).toBeCloseTo(200 - s.stroke, 5)
      expect(s.rearAxle.y).toBeCloseTo(s.wheelTravel, 9)
    }
  })

  it('reports a leverage ratio matching the closed form', () => {
    const { samples } = okSweep(singlePivot())
    expect(samples[0]!.leverageRatio).toBeCloseTo(4, 1)
    for (const s of samples.slice(1, -1)) {
      expect(s.leverageRatio).toBeCloseTo(closedFormLeverage(s.stroke, s.wheelTravel), 3)
    }
    const last = samples.at(-1)!
    expect(last.leverageRatio).toBeCloseTo(closedFormLeverage(last.stroke, last.wheelTravel), 1)
  })

  it('puts the swingarm instant centre at the pivot', () => {
    for (const s of okSweep(singlePivot()).samples) {
      const ic = s.instantCentres.axle
      expect(ic?.kind).toBe('point')
      if (ic?.kind !== 'point') return
      expect(ic.x).toBeCloseTo(0, 6)
      expect(ic.y).toBeCloseTo(0, 6)
    }
  })
})
