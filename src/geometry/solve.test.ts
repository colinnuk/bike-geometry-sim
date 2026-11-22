import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseBikeFile } from '../library/bikeSchema'
import { TOLERANCES } from '../library/crossCheck'
import {
  FRONT_TYRE_CLEARANCE,
  solve,
  wheelRadius,
  type Derived,
  type Geometry,
  type StanceState,
} from './solve'

const deg = (d: number) => (d * Math.PI) / 180

// A frame whose axles sit level in frame coordinates with zero BB drop:
// stack is chosen so the front axle height equals the rear axle height (0).
// Front axle y = stack − (headTube + A-C)·sin HA + offset·cos HA = 0.
const HA = 65
const levelStack = (100 + 560) * Math.sin(deg(HA)) - 44 * Math.cos(deg(HA))

function levelGeometry(): Geometry {
  return {
    frame: {
      stack: levelStack,
      reach: 450,
      headAngle: HA,
      seatAngle: 76,
      headTubeLength: 100,
      seatTubeLength: 420,
      chainstayLength: 430,
      bbDrop: 0,
    },
    fork: { axleToCrown: 560, offset: 44 },
    wheels: {
      front: { rim: '29', tyreWidth: 60 },
      rear: { rim: '29', tyreWidth: 60 },
    },
  }
}

function solveOk(geometry: Geometry, state?: StanceState) {
  const result = solve(geometry, state)
  if (!result.ok) throw new Error(`expected ok, got ${result.error.message}`)
  return result
}

describe('solve: equal wheels with level axles', () => {
  it('gives trail = (R·cos HA − offset) / sin HA', () => {
    // R = (622 + 2·60) / 2 = 371; (371·0.422618 − 44) / 0.906308 ≈ 124.45
    const { derived } = solveOk(levelGeometry())

    expect(derived.trail).toBeCloseTo(124.45, 1)
  })

  it('keeps effective angles equal to nominal ones', () => {
    const { derived } = solveOk(levelGeometry())

    expect(derived.headAngle).toBe(65)
    expect(derived.seatAngle).toBe(76)
    expect(derived.effectiveHeadAngle).toBeCloseTo(65, 2)
    expect(derived.effectiveSeatAngle).toBeCloseTo(76, 2)
  })

  it('stands both tyres on the ground at y = 0', () => {
    const { points, derived } = solveOk(levelGeometry())

    expect(points.frontRadius).toBe(371)
    expect(points.rearRadius).toBe(371)
    expect(points.frontAxle.y).toBeCloseTo(371, 6)
    expect(points.rearAxle.y).toBeCloseTo(371, 6)
    expect(points.frontContact).toEqual({ x: points.frontAxle.x, y: 0 })
    expect(points.rearContact).toEqual({ x: points.rearAxle.x, y: 0 })
    // Zero BB drop: the BB sits at axle height.
    expect(derived.bbHeight).toBeCloseTo(371, 6)
  })

  it('measures wheelbase and front centre horizontally', () => {
    // Front axle x = reach + (HT + A-C)·cos HA + offset·sin HA ≈ 768.81
    const { derived } = solveOk(levelGeometry())

    expect(derived.frontCentre).toBeCloseTo(768.81, 1)
    expect(derived.wheelbase).toBeCloseTo(1198.81, 1)
  })
})

describe('solve: mullet (27.5" rear, 29" front)', () => {
  it('pitches the bike back, changing both effective angles by the pitch', () => {
    const geometry = levelGeometry()
    geometry.wheels.rear = { rim: '27.5', tyreWidth: 60 }
    // Rear radius 352 vs front 371: pitch = asin(19 / 1198.81) ≈ 0.908°.
    // The front rises relative to the rear, so the angles get slacker.
    const { derived, points } = solveOk(geometry)

    expect(points.rearAxle.y).toBeCloseTo(352, 6)
    expect(points.frontAxle.y).toBeCloseTo(371, 6)
    expect(derived.headAngle).toBe(65)
    expect(derived.effectiveHeadAngle).toBeCloseTo(65 - 0.908, 2)
    expect(derived.effectiveSeatAngle).toBeCloseTo(76 - 0.908, 2)
  })
})

describe('solve: lower headset stack', () => {
  const distance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y)

  it('puts the crown that far below the head tube along the steering axis', () => {
    const geometry = levelGeometry()
    geometry.fork.lowerHeadsetStack = 12
    const { points } = solveOk(geometry)

    expect(distance(points.headTubeBottom, points.crown)).toBeCloseTo(12, 6)
  })

  it('moves the front axle along the steering axis by exactly that amount', () => {
    const withStack = levelGeometry()
    withStack.fork.lowerHeadsetStack = 12
    const longerFork = levelGeometry()
    longerFork.fork.axleToCrown = 572

    const a = solveOk(withStack)
    const b = solveOk(longerFork)

    expect(distance(a.points.headTubeTop, a.points.frontAxle)).toBeCloseTo(
      distance(b.points.headTubeTop, b.points.frontAxle),
      6,
    )
    expect(a.derived.trail).toBeCloseTo(b.derived.trail, 6)
    expect(a.derived.wheelbase).toBeCloseTo(b.derived.wheelbase, 6)
    expect(a.derived.wheelbase).toBeGreaterThan(solveOk(levelGeometry()).derived.wheelbase)
  })
})

describe('solve: effective top tube', () => {
  it('is reach + stack / tan(SA) in the nominal frame, even when pitched', () => {
    // 450 + 579.57 / tan 76° ≈ 594.50
    const level = solveOk(levelGeometry())
    const mullet = levelGeometry()
    mullet.wheels.rear = { rim: '26', tyreWidth: 60 }

    expect(level.derived.effectiveTopTube).toBeCloseTo(594.5, 1)
    expect(solveOk(mullet).derived.effectiveTopTube).toBeCloseTo(594.5, 1)
  })
})

describe('solve: stance state', () => {
  const pointKeys = [
    'bb',
    'rearAxle',
    'frontAxle',
    'headTubeTop',
    'headTubeBottom',
    'crown',
    'seatTubeTop',
  ] as const

  function expectSameSolve(a: Geometry, aState: StanceState, b: Geometry) {
    const x = solveOk(a, aState)
    const y = solveOk(b)
    for (const key of pointKeys) {
      expect(x.points[key].x).toBeCloseTo(y.points[key].x, 6)
      expect(x.points[key].y).toBeCloseTo(y.points[key].y, 6)
    }
    for (const key of Object.keys(y.derived) as (keyof Derived)[]) {
      expect(x.derived[key]).toBeCloseTo(y.derived[key], 6)
    }
  }

  it('gives the same result with an empty state as with none', () => {
    expectSameSolve(levelGeometry(), {}, levelGeometry())
  })

  it('treats a rear-axle override like the equivalent chainstay and BB drop', () => {
    // Chainstay 445, drop 20: axle at (−√(445² − 20²), 20).
    const shorter = levelGeometry()
    shorter.frame.chainstayLength = 445
    shorter.frame.bbDrop = 20
    const rearAxle = { x: -Math.sqrt(445 ** 2 - 20 ** 2), y: 20 }

    expectSameSolve(levelGeometry(), { rearAxle }, shorter)
  })

  it('treats a fork compression of t like axle-to-crown − t', () => {
    const shorter = levelGeometry()
    shorter.fork.axleToCrown = 560 - 80

    expectSameSolve(levelGeometry(), { forkCompression: 80 }, shorter)
  })

  it('reports the fork’s travel and compression with the points, for drawing', () => {
    const suspended = levelGeometry()
    suspended.fork.travel = 140
    expect(solveOk(suspended, { forkCompression: 30 }).points).toMatchObject({
      forkTravel: 140,
      forkCompression: 30,
    })
    expect(solveOk(levelGeometry()).points).toMatchObject({ forkTravel: 0, forkCompression: 0 })
  })

  it('maps nominal-frame points onto the stance points', () => {
    const geometry = levelGeometry()
    geometry.wheels.rear = { rim: '27.5', tyreWidth: 60 }
    geometry.frame.bbDrop = 25
    const { points, toStance } = solveOk(geometry, { forkCompression: 40 })

    const rearAxle = { x: -Math.sqrt(430 ** 2 - 25 ** 2), y: 25 }
    const headTubeTop = { x: 450, y: levelStack }
    const steer = { x: Math.cos(deg(HA)), y: -Math.sin(deg(HA)) }
    const crown = { x: 450 + 100 * steer.x, y: levelStack + 100 * steer.y }
    const frontAxle = {
      x: crown.x + 520 * steer.x + 44 * Math.sin(deg(HA)),
      y: crown.y + 520 * steer.y + 44 * Math.cos(deg(HA)),
    }
    const pairs = [
      [{ x: 0, y: 0 }, points.bb],
      [rearAxle, points.rearAxle],
      [frontAxle, points.frontAxle],
      [headTubeTop, points.headTubeTop],
      [crown, points.headTubeBottom],
    ] as const
    for (const [nominal, stance] of pairs) {
      expect(toStance(nominal).x).toBeCloseTo(stance.x, 6)
      expect(toStance(nominal).y).toBeCloseTo(stance.y, 6)
    }
  })

  it('maps stance points back to the nominal frame, through any fork compression', () => {
    const geometry = levelGeometry()
    geometry.wheels.rear = { rim: '27.5', tyreWidth: 60 }
    const { points, fromStance } = solveOk(geometry, { forkCompression: 40 })

    expect(fromStance(points.bb).x).toBeCloseTo(0, 9)
    expect(fromStance(points.bb).y).toBeCloseTo(0, 9)
    expect(fromStance(points.headTubeTop).x).toBeCloseTo(450, 9)
    expect(fromStance(points.headTubeTop).y).toBeCloseTo(levelStack, 9)
  })

  it('exposes the stance transform as a rotation by pitch plus a translation', () => {
    const geometry = levelGeometry()
    geometry.wheels.rear = { rim: '27.5', tyreWidth: 60 }
    const { stance, toStance } = solveOk(geometry)
    const p = { x: 123, y: 456 }
    const c = Math.cos(stance.pitch)
    const s = Math.sin(stance.pitch)

    // Mullet pitch ≈ asin(19 / 1198.81), front up.
    expect(stance.pitch).toBeCloseTo(Math.asin(19 / 1198.81), 6)
    expect(toStance(p).x).toBeCloseTo(p.x * c - p.y * s + stance.translation.x, 6)
    expect(toStance(p).y).toBeCloseTo(p.x * s + p.y * c + stance.translation.y, 6)
  })

  it('blames the fork when the compression is not finite', () => {
    expect(solve(levelGeometry(), { forkCompression: NaN })).toMatchObject({
      ok: false,
      error: { field: 'axleToCrown' },
    })
  })
})

describe('solve: live reach, stack and chainstay', () => {
  it('equals the frame values when the bike is unpitched', () => {
    const { derived } = solveOk(levelGeometry())

    expect(derived.reach).toBeCloseTo(450, 6)
    expect(derived.stack).toBeCloseTo(levelStack, 6)
    expect(derived.nominalReach).toBe(450)
    expect(derived.nominalStack).toBe(levelStack)
    expect(derived.chainstayLength).toBeCloseTo(430, 6)
  })

  it('rotates BB-to-head-tube by the pitch and measures the overridden chainstay', () => {
    // Rear axle raised to (−420, 100): chainstay √(420² + 100²) ≈ 431.74.
    // Axles: rear (−420, 100), front (768.81, 0). Pitch rotates the front
    // up to rear height: θ = atan2(100, 1188.81) ≈ 4.808°.
    // Reach = 450·cos θ − 579.57·sin θ ≈ 399.84
    // Stack = 450·sin θ + 579.57·cos θ ≈ 615.25
    const { derived } = solveOk(levelGeometry(), { rearAxle: { x: -420, y: 100 } })

    expect(derived.chainstayLength).toBeCloseTo(431.74, 2)
    expect(derived.bbDrop).toBe(100)
    expect(derived.reach).toBeCloseTo(399.84, 1)
    expect(derived.stack).toBeCloseTo(615.25, 1)
    expect(derived.nominalReach).toBe(450)
  })
})

describe('solve: errors', () => {
  it('blames the chainstay when it is not longer than the BB drop', () => {
    const geometry = levelGeometry()
    geometry.frame.chainstayLength = 50
    geometry.frame.bbDrop = 60

    const result = solve(geometry)

    expect(result).toMatchObject({ ok: false, error: { field: 'chainstayLength' } })
  })

  it('treats a chainstay equal to the BB drop as invalid', () => {
    const geometry = levelGeometry()
    geometry.frame.chainstayLength = 60
    geometry.frame.bbDrop = -60

    expect(solve(geometry)).toMatchObject({ ok: false, error: { field: 'chainstayLength' } })
  })

  it('reports no ground solution when the axles are closer than the radius difference', () => {
    // Put the rear axle almost on the front one, then mismatch the wheels.
    const geometry = levelGeometry()
    geometry.wheels.rear = { rim: '26', tyreWidth: 23 }
    const solved = solveOk(geometry)
    const frontAxle = solved.fromStance(solved.points.frontAxle)

    const result = solve(geometry, { rearAxle: { x: frontAxle.x - 10, y: frontAxle.y } })

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.field).toBe('chainstayLength')
      expect(result.error.message).toMatch(/ground/i)
    }
  })

  it('rejects a front tyre that reaches the fork crown', () => {
    const geometry = levelGeometry()
    // A long, low front end lays the down tube flat, and a tall lower headset
    // drops the crown well below where it meets the head tube.
    geometry.frame.reach = 600
    geometry.frame.stack = 450
    geometry.fork.lowerHeadsetStack = 40
    const radius = wheelRadius(geometry.wheels.front)
    // Crown to axle is hypot(axleToCrown, offset); leave just under the clearance.
    geometry.fork.offset = 0
    geometry.fork.axleToCrown = radius + FRONT_TYRE_CLEARANCE - 1

    expect(solve(geometry)).toMatchObject({
      ok: false,
      error: { field: 'axleToCrown', message: expect.stringMatching(/crown/) },
    })
    geometry.fork.axleToCrown += 2
    expect(solve(geometry).ok).toBe(true)
  })

  it('rejects a front tyre that reaches the down tube', () => {
    // A short, low front end pulls the down tube over the tyre.
    const geometry = levelGeometry()
    geometry.frame.reach = 300
    geometry.frame.stack = 450
    geometry.frame.headTubeLength = 60
    geometry.fork.axleToCrown = 400

    expect(solve(geometry)).toMatchObject({
      ok: false,
      error: { field: 'axleToCrown', message: expect.stringMatching(/down tube/) },
    })
  })

  it('checks the tyre with the fork extended, whatever the compression', () => {
    const geometry = levelGeometry()
    geometry.fork.travel = 150

    expect(solve(geometry, { forkCompression: 150 }).ok).toBe(true)
  })

  it.each([
    ['headAngle', NaN],
    ['reach', Infinity],
    ['bbDrop', -Infinity],
  ] as const)('blames %s when it is not finite', (field, value) => {
    const geometry = levelGeometry()
    geometry.frame[field] = value

    expect(solve(geometry)).toMatchObject({ ok: false, error: { field } })
  })

  it('blames the fork and wheel fields that are not finite', () => {
    const fork = levelGeometry()
    fork.fork.offset = NaN
    const tyre = levelGeometry()
    tyre.wheels.rear.tyreWidth = NaN

    expect(solve(fork)).toMatchObject({ ok: false, error: { field: 'offset' } })
    expect(solve(tyre)).toMatchObject({ ok: false, error: { field: 'rearTyreWidth' } })
  })

  it('reports a non-finite output instead of returning it', () => {
    const geometry = levelGeometry()
    geometry.frame.seatAngle = 0 // tan 0 → ETT is infinite

    expect(solve(geometry)).toMatchObject({ ok: false, error: { field: 'seatAngle' } })
  })

  it('never throws on malformed input', () => {
    expect(() => solve({} as Geometry)).not.toThrow()
    expect(solve({} as Geometry).ok).toBe(false)
  })
})

describe('solve: seed library', () => {
  const root = resolve(import.meta.dirname, '../../public/bikes')
  const seeds = ['xc', 'trail', 'enduro', 'road', 'gravel'].map((model) => {
    const path = `generic/${model}/M.json`
    const parsed = parseBikeFile(JSON.parse(readFileSync(join(root, path), 'utf8')))
    if (!parsed.ok) throw new Error(`${path}: ${parsed.errors.join('; ')}`)
    return [path, parsed.bike] as const
  })

  it.each(seeds)('%s: published values agree with the solver within tolerance', (_, bike) => {
    for (const config of bike.configurations) {
      const { derived } = solveOk(config)
      const published = config.published ?? {}
      expect(Object.keys(published).length).toBeGreaterThan(0)
      for (const [field, value] of Object.entries(published)) {
        expect(Math.abs(value - derived[field as keyof typeof published])).toBeLessThanOrEqual(
          TOLERANCES.length,
        )
      }
    }
  })
})
