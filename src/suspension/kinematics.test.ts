import type { Suspension } from '../library/bikeSchema'
import {
  antiRise,
  antiSquat,
  chainGrowth,
  chainPath,
  chainRuns,
  chainWraps,
  chipCombinationLabel,
  chipCombinationCount,
  chipCombinations,
  chipMovedPoints,
  defaultChips,
  pedalKickback,
  poseAtStroke,
  resolveChips,
  sprocketRadius,
  sweepSuspension,
  withChips,
  type ChainWrap,
  type GroundStance,
  type Sweep,
} from './kinematics'
import { virtualWorkSteps } from '../test/virtualWork'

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

  it('gives the instant centres at the stroke, as the sweep has them at its samples', () => {
    const suspension = fourBar({ x: -400, y: 100 })
    const sweep = okSweep(suspension)
    for (const sample of [sweep.samples[0]!, sweep.samples[37]!, sweep.samples.at(-1)!]) {
      const result = poseAtStroke(suspension, sweep, sample.stroke)
      if (!result.ok) throw new Error(result.error.message)
      const [ic, expected] = [result.pose.instantCentres.axle, sample.instantCentres.axle]
      if (ic?.kind !== 'point' || expected?.kind !== 'point') throw new Error('expected points')
      expect(ic.x).toBeCloseTo(expected.x, 6)
      expect(ic.y).toBeCloseTo(expected.y, 6)
    }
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

/**
 * High single pivot at (−60, 250), well above the chain line. The swingarm
 * carries the axle and a shock eye 100 mm above the pivot; the shock runs
 * 200 mm forward to a frame eye. An idler can sit on the pivot.
 */
const highPivot = (idler?: Suspension['idler']): Suspension => ({
  points: {
    pivot: { x: -60, y: 250 },
    axle: { x: -430, y: 30 },
    armEye: { x: -60, y: 350 },
    frameEye: { x: 140, y: 350 },
  },
  bodies: [
    { id: 'frame', points: ['pivot', 'frameEye'] },
    { id: 'swingarm', points: ['pivot', 'axle', 'armEye'] },
  ],
  shock: { bodyEye: 'frameEye', shaftEye: 'armEye', eyeToEye: 200, stroke: 50 },
  rearAxle: 'axle',
  caliperBody: 'swingarm',
  idler,
  drivetrain,
})

const polylineLength = (path: readonly { x: number; y: number }[]) =>
  path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - path[i]!.x, p.y - path[i]!.y), 0)

describe('sprocketRadius', () => {
  it('is the pitch radius 12.7 / (2 sin(π/N))', () => {
    expect(sprocketRadius(32)).toBeCloseTo(12.7 / (2 * Math.sin(Math.PI / 32)), 12)
    expect(sprocketRadius(10)).toBeCloseTo(20.549, 3)
  })
})

describe('chainGrowth', () => {
  /** The swingarm's rotation from top-out (rad, counter-clockwise positive). */
  const rotation = (sweep: Sweep, i: number) =>
    sweep.samples[i]!.poses.swingarm!.angle - sweep.samples[0]!.poses.swingarm!.angle

  it('is r_idler·Δφ, whatever the cog, with the idler concentric with the main pivot', () => {
    // The cassette is locked to the swingarm: the run from the idler round the cog
    // turns rigidly with the swingarm about the idler's centre.
    for (const body of ['frame', 'swingarm']) {
      const suspension = highPivot({ point: 'pivot', body, teeth: 16 })
      const sweep = okSweep(suspension)
      for (const cog of [10, 52]) {
        const growth = chainGrowth(suspension, sweep, cog)
        expect(growth).toHaveLength(sweep.samples.length)
        expect(growth[0]!.growth).toBeCloseTo(0, 9)
        growth.forEach((g, i) => {
          expect(g.wheelTravel).toBe(sweep.samples[i]!.wheelTravel)
          expect(g.growth).toBeCloseTo(sprocketRadius(16) * rotation(sweep, i), 6)
        })
      }
    }
  })

  it('without an idler, a pivot at the BB grows by r_ring·Δφ: the cranks turn with the swingarm', () => {
    const suspension = singlePivot()
    const sweep = okSweep(suspension)
    for (const cog of [10, 52]) {
      chainGrowth(suspension, sweep, cog).forEach((g, i) => {
        expect(g.growth).toBeCloseTo(sprocketRadius(32) * rotation(sweep, i), 6)
      })
    }
  })

  it('a high pivot without an idler grows the chain under compression', () => {
    const suspension = highPivot()
    const growth = chainGrowth(suspension, okSweep(suspension), 10)
    expect(growth.at(-1)!.growth).toBeGreaterThan(5)
  })

  it('turns the axle body against the chain force: dL/dθ is minus the chain line’s arm about its instant centre', () => {
    // Virtual work holds whatever the linkage: a moving instant centre (a
    // non-parallelogram four-bar with the axle on the coupler), a fixed pivot,
    // and a pivot with a frame idler, in the smallest and largest cogs.
    const linkages = [
      fourBar({ x: -400, y: 100 }),
      highPivot(),
      highPivot({ point: 'pivot', body: 'frame', teeth: 16 }),
    ]
    for (const suspension of linkages) {
      const sweep = okSweep(suspension)
      for (const cog of [10, 52]) {
        const steps = virtualWorkSteps(suspension, sweep, cog)
        expect(steps.length).toBeGreaterThan(sweep.samples.length / 2)
        expect(Math.max(...steps.map((s) => s.residual))).toBeLessThan(0.02)
        // The check has teeth: a cassette fixed to the frame would be off by the cog's turn.
        const turns = steps.map((s) => s.cogTurn).sort((a, b) => a - b)
        expect(turns[turns.length >> 1]).toBeGreaterThan(0.05)
      }
    }
  })

  it('gives pedal kickback = growth × 360 / (chainring teeth × 12.7)', () => {
    const suspension = highPivot()
    for (const g of chainGrowth(suspension, okSweep(suspension), 24)) {
      expect(g.kickback).toBeCloseTo((g.growth * 360) / (32 * 12.7), 9)
    }
    expect(pedalKickback(12.7, 36)).toBeCloseTo(10, 12)
  })
})

/**
 * A level stance for hand computation: the nominal frame raised 350 mm (BB
 * height 350, a 350 mm rear wheel), front contact at x = 800.
 */
const levelStance = (sample: { rearAxle: { x: number } }): GroundStance => ({
  toStance: (p) => ({ x: p.x, y: p.y + 350 }),
  rearContact: { x: sample.rearAxle.x, y: 0 },
  frontContact: { x: 800, y: 0 },
})

describe('anti-squat and anti-rise', () => {
  const COM = 1000

  it('anti-rise runs from the rear contact through the pivot (single pivot at the BB)', () => {
    // Top-out: contact (−400, 0), pivot (0, 350): height at x = 800 is 350 × 1200 / 400 = 1050.
    const suspension = singlePivot()
    const top = okSweep(suspension).samples[0]!
    expect(antiRise(top, levelStance(top), COM)).toBeCloseTo(105, 6)
    // A 1200 mm CoM: 1050 / 1200.
    expect(antiRise(top, levelStance(top), 1200)).toBeCloseTo(87.5, 6)
  })

  it('anti-squat meets the chain line at its homothetic centre (single pivot at the BB)', () => {
    // At top-out the axle moves straight up, so the axle-to-IC line is y = 0
    // (nominal), through the pivot and both sprocket centres. The chain's top
    // tangent crosses it at the external homothetic centre, x = −400·r₁/(r₁ − r₂).
    // The line from the contact (−400, 0) through (x, 350) is at
    // 350 × 1200 / (x + 400) when it reaches x = 800.
    const suspension = singlePivot()
    const top = okSweep(suspension).samples[0]!
    const r1 = 12.7 / (2 * Math.sin(Math.PI / 32))
    const r2 = 12.7 / (2 * Math.sin(Math.PI / 10))
    const x = (-400 * r1) / (r1 - r2) // ≈ −585.8, behind the axle
    const expected = ((350 * 1200) / (x + 400) / COM) * 100 // ≈ −226%
    expect(antiSquat(suspension, top, 10, levelStance(top), COM)).toBeCloseTo(expected, 4)
    expect(expected).toBeCloseTo(-226, 0)
  })

  it('anti-squat is null when the chain line is parallel to the axle-to-IC line', () => {
    // Equal ring and cog: the top tangent is y = r, parallel to y = 0.
    const suspension = singlePivot()
    const top = okSweep(suspension).samples[0]!
    expect(antiSquat(suspension, top, 32, levelStance(top), COM)).toBeNull()
  })

  it('anti-rise with a translating caliper body runs along the perpendicular direction', () => {
    // Parallelogram coupler: its IC is at infinity, so the brake line runs
    // from the contact along the links, (−cosθ, sinθ), reaching
    // −(800 − contact x)·tanθ at the front contact.
    const suspension = { ...fourBar(), caliperBody: 'coupler' }
    for (const s of okSweep(suspension).samples.filter((_, i) => i % 20 === 0)) {
      const t = thetaOf(s.wheelTravel)
      const stance = levelStance(s)
      const height = -(800 - s.rearAxle.x) * Math.tan(t)
      expect(antiRise(s, stance, COM)).toBeCloseTo((height / COM) * 100, 6)
    }
  })

  it('anti-rise is null without a caliper instant centre (caliper on the frame)', () => {
    const suspension = { ...singlePivot(), caliperBody: 'frame' }
    const top = okSweep(suspension).samples[0]!
    expect(antiRise(top, levelStance(top), COM)).toBeNull()
  })

  it('both are null without a positive CoM height', () => {
    const suspension = singlePivot()
    const top = okSweep(suspension).samples[0]!
    expect(antiRise(top, levelStance(top), 0)).toBeNull()
    expect(antiSquat(suspension, top, 10, levelStance(top), 0)).toBeNull()
  })

  it('anti-squat measures in the stance, so a pitched stance changes it', () => {
    const suspension = singlePivot()
    const top = okSweep(suspension).samples[0]!
    const pitch = 0.05
    const pitched: GroundStance = {
      toStance: (p) => ({
        x: p.x * Math.cos(pitch) - p.y * Math.sin(pitch),
        y: p.x * Math.sin(pitch) + p.y * Math.cos(pitch) + 350,
      }),
      rearContact: { x: -400 * Math.cos(pitch), y: 0 },
      frontContact: { x: 800, y: 0 },
    }
    // Rotating the frame about the pivot tilts the line through it: hand-computed
    // anti-rise from contact (−400 cos p, 0) through (0, 350).
    const expected = ((350 * (800 + 400 * Math.cos(pitch))) / (400 * Math.cos(pitch)) / COM) * 100
    expect(antiRise(top, pitched, COM)).toBeCloseTo(expected, 6)
    expect(antiSquat(suspension, top, 10, pitched, COM)).not.toBeCloseTo(
      antiSquat(suspension, top, 10, levelStance(top), COM)!,
      0,
    )
  })
})

describe('chainPath', () => {
  it('runs from the bottom of the chainring, over both sprockets, to the bottom of the cog', () => {
    const suspension = highPivot({ point: 'pivot', body: 'swingarm', teeth: 16 })
    const sweep = okSweep(suspension)
    const pose = sweep.samples[0]!
    const path = chainPath(suspension, pose, 10)
    expect(path[0]!.x).toBeCloseTo(0, 9)
    expect(path[0]!.y).toBeCloseTo(-sprocketRadius(32), 9)
    expect(path.at(-1)!.x).toBeCloseTo(pose.rearAxle.x, 9)
    expect(path.at(-1)!.y).toBeCloseTo(pose.rearAxle.y - sprocketRadius(10), 9)
    // Over the top of the chainring and the idler.
    expect(Math.max(...path.map((p) => p.y))).toBeCloseTo(250 + sprocketRadius(16), 0)
  })

  it('passes under an idler that sits below the straight chain line', () => {
    const base = highPivot()
    const suspension: Suspension = {
      ...base,
      points: { ...base.points, idler: { x: -200, y: 30 } },
      bodies: [{ id: 'frame', points: ['pivot', 'frameEye', 'idler'] }, base.bodies[1]!],
      idler: { point: 'idler', body: 'frame', teeth: 14 },
    }
    const path = chainPath(suspension, okSweep(suspension).samples[0]!, 10)
    const near = path.filter((p) => Math.abs(p.x + 200) < 1)
    expect(near.length).toBeGreaterThan(0)
    expect(Math.max(...near.map((p) => p.y))).toBeCloseTo(30 - sprocketRadius(14), 1)
  })

  it('grows in length by the chain growth, less the cassette turning with the swingarm', () => {
    // The path ends at the bottom of the cog in frame coordinates; chain growth
    // locks the cassette to the swingarm, which adds r_cog·Δφ.
    const suspension = highPivot()
    const sweep = okSweep(suspension)
    const growth = chainGrowth(suspension, sweep, 10).at(-1)!.growth
    const turned =
      sprocketRadius(10) *
      (sweep.samples.at(-1)!.poses.swingarm!.angle - sweep.samples[0]!.poses.swingarm!.angle)
    const top = polylineLength(chainPath(suspension, sweep.samples[0]!, 10))
    const bottom = polylineLength(chainPath(suspension, sweep.samples.at(-1)!, 10))
    expect(bottom - top + turned).toBeCloseTo(growth, 0)
  })
})

describe('chainWraps', () => {
  /** Where a wrap leaves its sprocket. */
  const end = (w: ChainWrap) => {
    const angle = Math.atan2(w.from.y - w.centre.y, w.from.x - w.centre.x) + w.sweep
    return {
      x: w.centre.x + w.radius * Math.cos(angle),
      y: w.centre.y + w.radius * Math.sin(angle),
    }
  }

  it('wraps the chainring, the idler and the cog in order, from the bottom of the ring to the bottom of the cog', () => {
    const suspension = highPivot({ point: 'pivot', body: 'swingarm', teeth: 16 })
    const pose = okSweep(suspension).samples[0]!
    const wraps = chainWraps(suspension, pose, 10)

    expect(wraps.map((w) => w.radius)).toEqual([
      sprocketRadius(32),
      sprocketRadius(16),
      sprocketRadius(10),
    ])
    const [ring, idler, cog] = wraps
    expect(ring!.centre).toEqual({ x: 0, y: 0 })
    expect(ring!.from.x).toBeCloseTo(0, 9)
    expect(ring!.from.y).toBeCloseTo(-sprocketRadius(32), 9)
    // Over the top of the ring, counter-clockwise: about half a turn.
    expect(ring!.sweep).toBeGreaterThan(Math.PI / 2)
    expect(idler!.centre).toEqual(pose.points.pivot)
    expect(idler!.sweep).toBeGreaterThan(0)
    expect(cog!.centre).toEqual(pose.rearAxle)
    expect(end(cog!).x).toBeCloseTo(pose.rearAxle.x, 9)
    expect(end(cog!).y).toBeCloseTo(pose.rearAxle.y - sprocketRadius(10), 9)
  })

  it('wraps an idler below the straight chain line clockwise', () => {
    const base = highPivot()
    const suspension: Suspension = {
      ...base,
      points: { ...base.points, idler: { x: -200, y: 30 } },
      bodies: [{ id: 'frame', points: ['pivot', 'frameEye', 'idler'] }, base.bodies[1]!],
      idler: { point: 'idler', body: 'frame', teeth: 14 },
    }
    const idler = chainWraps(suspension, okSweep(suspension).samples[0]!, 10)[1]!
    expect(idler.sweep).toBeLessThan(0)
  })

  it('traces the same run as chainPath', () => {
    const suspension = highPivot({ point: 'pivot', body: 'swingarm', teeth: 16 })
    const pose = okSweep(suspension).samples.at(-1)!
    const wraps = chainWraps(suspension, pose, 10)
    const path = chainPath(suspension, pose, 10)
    expect(path[0]!.x).toBeCloseTo(wraps[0]!.from.x, 9)
    expect(path.at(-1)!.y).toBeCloseTo(end(wraps.at(-1)!).y, 9)
  })
})

describe('jackshaft', () => {
  /** The swingarm's rotation from top-out (rad, counter-clockwise positive). */
  const rotation = (sweep: Sweep, i: number) =>
    sweep.samples[i]!.poses.swingarm!.angle - sweep.samples[0]!.poses.swingarm!.angle

  /** A body's suspension with `point` added to it (and to `points`). */
  const withPoint = (s: Suspension, body: string, point: string, at: { x: number; y: number }) => ({
    ...s,
    points: { ...s.points, [point]: at },
    bodies: s.bodies.map((b) => (b.id === body ? { ...b, points: [...b.points, point] } : b)),
  })

  /** The high pivot with a frame jackshaft behind and above the BB. */
  const frameJackshaft = (inputTeeth = 18, outputTeeth = 14): Suspension => ({
    ...withPoint(highPivot(), 'frame', 'jack', { x: -30, y: 150 }),
    jackshaft: { point: 'jack', body: 'frame', inputTeeth, outputTeeth },
  })

  it('a frame jackshaft concentric with the main pivot grows the main chain by r_out·Δφ, whatever the cog', () => {
    const suspension: Suspension = {
      ...highPivot(),
      jackshaft: { point: 'pivot', body: 'frame', inputTeeth: 18, outputTeeth: 16 },
    }
    const sweep = okSweep(suspension)
    for (const cog of [10, 16]) {
      chainGrowth(suspension, sweep, cog).forEach((g, i) => {
        expect(g.growth).toBeCloseTo(sprocketRadius(16) * rotation(sweep, i), 6)
        expect(g.primaryGrowth).toBeCloseTo(0, 9)
      })
    }
  })

  it('kickback scales with inputTeeth / chainring and inversely with outputTeeth', () => {
    // 18T in, 12T out, 32T ring: 360 × g × 18 / (12 × 12.7 × 32).
    const suspension = frameJackshaft(18, 12)
    const growth = chainGrowth(suspension, okSweep(suspension), 10)
    expect(growth.at(-1)!.growth).toBeGreaterThan(5)
    for (const g of growth) {
      expect(g.primaryGrowth).toBeCloseTo(0, 9)
      expect(g.kickback).toBeCloseTo((g.growth * 360 * 18) / (12 * 12.7 * 32), 9)
    }
    // Doubling the input sprocket doubles kickback; the main chain doesn't change.
    const doubled = chainGrowth(frameJackshaft(36, 12), okSweep(suspension), 10)
    doubled.forEach((g, i) => {
      expect(g.growth).toBeCloseTo(growth[i]!.growth, 9)
      expect(g.kickback).toBeCloseTo(2 * growth[i]!.kickback, 9)
    })
  })

  it('a link-mounted jackshaft grows the primary chain, and both runs add to kickback', () => {
    // Single pivot at the BB, shaft on the swingarm and locked to it: the primary
    // run is a ring and a sprocket on an arm about the ring's centre, growing
    // r_ring·Δφ; the main run turns rigidly with the arm, so it doesn't grow.
    const suspension: Suspension = {
      ...withPoint(singlePivot(), 'swingarm', 'jack', { x: -120, y: 60 }),
      jackshaft: { point: 'jack', body: 'swingarm', inputTeeth: 20, outputTeeth: 14 },
    }
    const sweep = okSweep(suspension)
    const growth = chainGrowth(suspension, sweep, 10)
    expect(Math.abs(growth.at(-1)!.primaryGrowth)).toBeGreaterThan(1)
    growth.forEach((g, i) => {
      const phi = rotation(sweep, i)
      const main = 0
      const primary = sprocketRadius(32) * phi
      expect(g.growth).toBeCloseTo(main, 6)
      expect(g.primaryGrowth).toBeCloseTo(primary, 6)
      expect(g.kickback).toBeCloseTo(
        360 * ((main / (14 * 12.7)) * (20 / 32) + primary / (32 * 12.7)),
        6,
      )
    })
  })

  it('works with an idler: concentric with the main pivot, growth is r_idler·Δφ', () => {
    const suspension: Suspension = {
      ...frameJackshaft(),
      idler: { point: 'pivot', body: 'frame', teeth: 16 },
    }
    const sweep = okSweep(suspension)
    chainGrowth(suspension, sweep, 10).forEach((g, i) => {
      expect(g.growth).toBeCloseTo(sprocketRadius(16) * rotation(sweep, i), 6)
    })
    const { main } = chainRuns(suspension, sweep.samples[0]!, 10)
    expect(main.map((w) => w.centre)).toEqual([
      { x: -30, y: 150 },
      sweep.samples[0]!.points.pivot,
      sweep.samples[0]!.rearAxle,
    ])
  })

  it('takes the idler side from the jackshaft-to-cog line, not the chainring’s', () => {
    // Below the jackshaft-to-cog line but above where the chainring-to-cog line would run.
    const base = frameJackshaft()
    const suspension: Suspension = {
      ...withPoint(base, 'frame', 'idler', { x: -200, y: 95 }),
      idler: { point: 'idler', body: 'frame', teeth: 14 },
    }
    const { main } = chainRuns(suspension, okSweep(suspension).samples[0]!, 10)
    expect(main[1]!.sweep).toBeLessThan(0)
  })

  it('returns both runs: primary from the chainring to the input sprocket, main from the output sprocket to the cog', () => {
    const suspension = frameJackshaft(18, 14)
    const pose = okSweep(suspension).samples[0]!
    const { primary, main } = chainRuns(suspension, pose, 10)
    expect(primary.map((w) => [w.centre, w.radius])).toEqual([
      [{ x: 0, y: 0 }, sprocketRadius(32)],
      [{ x: -30, y: 150 }, sprocketRadius(18)],
    ])
    expect(main.map((w) => [w.centre, w.radius])).toEqual([
      [{ x: -30, y: 150 }, sprocketRadius(14)],
      [pose.rearAxle, sprocketRadius(10)],
    ])
    // Callers that only want the main run keep using chainWraps.
    expect(chainWraps(suspension, pose, 10)).toEqual(main)
  })

  it('without a jackshaft, the primary run is empty and the main run is unchanged', () => {
    const suspension = highPivot({ point: 'pivot', body: 'frame', teeth: 16 })
    const pose = okSweep(suspension).samples[0]!
    const runs = chainRuns(suspension, pose, 10)
    expect(runs.primary).toEqual([])
    expect(runs.main[0]!.centre).toEqual({ x: 0, y: 0 })
    for (const g of chainGrowth(suspension, okSweep(suspension), 10)) {
      expect(g.primaryGrowth).toBe(0)
    }
  })

  it('anti-squat is defined across the travel, from the main chain leaving the cog', () => {
    const suspension = frameJackshaft()
    const samples = okSweep(suspension).samples
    for (const s of samples) {
      const value = antiSquat(suspension, s, 24, levelStance(s), 1000)
      expect(value).not.toBeNull()
      expect(Number.isFinite(value)).toBe(true)
    }
    // The tension line leaves the output sprocket, not the chainring.
    const top = samples[0]!
    expect(antiSquat(suspension, top, 24, levelStance(top), 1000)).not.toBeCloseTo(
      antiSquat(highPivot(), top, 24, levelStance(top), 1000)!,
      0,
    )
  })
})
