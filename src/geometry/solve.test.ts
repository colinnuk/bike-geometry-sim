import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseBikeFile } from '../library/bikeSchema'
import { TOLERANCES } from '../library/crossCheck'
import { solve, type Geometry } from './solve'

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

function solveOk(geometry: Geometry) {
  const result = solve(geometry)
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
    // Fold everything up so the axles nearly coincide, then mismatch the wheels.
    const geometry = levelGeometry()
    geometry.frame.reach = -400
    geometry.frame.stack = 0
    geometry.frame.headTubeLength = 0
    geometry.fork.axleToCrown = 0
    geometry.fork.offset = 0
    geometry.frame.chainstayLength = 400
    geometry.wheels.front = { rim: '29', tyreWidth: 75 }
    geometry.wheels.rear = { rim: '26', tyreWidth: 23 }

    const result = solve(geometry)

    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.error.field).toBe('chainstayLength')
      expect(result.error.message).toMatch(/ground/i)
    }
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
