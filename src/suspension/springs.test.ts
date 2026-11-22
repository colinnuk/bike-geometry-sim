import {
  LB_PER_IN,
  coilForce,
  nearestStandardRate,
  recommendedCoilRate,
  solveSag,
  wheelForce,
  wheelLoad,
  type LeverageCurve,
} from './springs'

/** A constant leverage ratio over `stroke` mm. */
const constant = (ratio: number, stroke: number): LeverageCurve => [
  { stroke: 0, leverageRatio: ratio },
  { stroke: stroke / 2, leverageRatio: ratio },
  { stroke, leverageRatio: ratio },
]

describe('wheel load', () => {
  it('is rider kg × 9.81 × the end’s bias', () => {
    // 80 kg × 9.81 = 784.8 N; 60% of it on the rear, 40% on the front.
    expect(wheelLoad(80, 0.6)).toBeCloseTo(470.88, 6)
    expect(wheelLoad(80, 0.4)).toBeCloseTo(313.92, 6)
  })
})

describe('coil spring', () => {
  it('pushes rate × stroke, with no preload', () => {
    expect(coilForce(70, 0)).toBe(0)
    expect(coilForce(70, 20)).toBe(1400)
  })

  it('pushes the wheel with the shock force ÷ leverage', () => {
    const curve = constant(2.5, 60)
    // 70 N/mm × 20 mm = 1400 N at the shock; 1400 / 2.5 = 560 N at the wheel.
    expect(wheelForce((s) => coilForce(70, s), curve, 20)).toBeCloseTo(560, 6)
  })

  it('sags to s = load·LR/k when the leverage ratio is constant', () => {
    // 470.88 N × 2.5 / 70 N/mm = 16.817 mm.
    const sag = solveSag((s) => coilForce(70, s), constant(2.5, 60), 470.88)
    expect(sag.status).toBe('ok')
    expect(sag.stroke).toBeCloseTo(16.8171, 3)
  })

  it('sags through a varying leverage ratio to where force ÷ LR meets the load', () => {
    // LR falls linearly from 3 at 0 to 2 at 60 mm: LR(s) = 3 − s/60.
    // 100 s / (3 − s/60) = 500  →  100 s = 1500 − 500 s / 60  →  s = 1500 / (100 + 8.333) = 13.846.
    const curve: LeverageCurve = Array.from({ length: 121 }, (_, i) => ({
      stroke: i / 2,
      leverageRatio: 3 - i / 2 / 60,
    }))
    const sag = solveSag((s) => coilForce(100, s), curve, 500)
    expect(sag.stroke).toBeCloseTo(13.846, 3)
  })

  it('reports "bottoms out" when the spring never reaches the load', () => {
    // At full stroke the wheel sees 10 × 60 / 2.5 = 240 N, short of 470.88 N.
    const sag = solveSag((s) => coilForce(10, s), constant(2.5, 60), 470.88)
    expect(sag).toEqual({ status: 'bottomsOut', stroke: 60 })
  })

  it('reports 0% sag when the force already meets the load at top-out', () => {
    expect(solveSag((s) => coilForce(70, s), constant(2.5, 60), 0)).toEqual({
      status: 'topOut',
      stroke: 0,
    })
  })
})

describe('coil rate recommendation', () => {
  it('reproduces the target sag', () => {
    const curve: LeverageCurve = Array.from({ length: 121 }, (_, i) => ({
      stroke: i / 2,
      leverageRatio: 3 - i / 2 / 60,
    }))
    // 30% of 60 mm = 18 mm, where LR = 2.7: k = 470.88 × 2.7 / 18 = 70.632 N/mm.
    const rate = recommendedCoilRate(470.88, curve, 18)!
    expect(rate).toBeCloseTo(70.632, 3)
    expect(solveSag((s) => coilForce(rate, s), curve, 470.88).stroke).toBeCloseTo(18, 6)
  })

  it('has none for a 0 mm target', () => {
    expect(recommendedCoilRate(470.88, constant(2.5, 60), 0)).toBeNull()
  })

  it('rounds to the nearest 25 lb/in standard rate', () => {
    // 1 lb/in = 0.175127 N/mm.
    expect(LB_PER_IN).toBe(0.175127)
    expect(nearestStandardRate(70.632)).toBe(400) // 403.3 lb/in
    expect(nearestStandardRate(74.4)).toBe(425) // 424.8 lb/in
    expect(nearestStandardRate(76.6)).toBe(425) // 437.4 lb/in
    expect(nearestStandardRate(76.7)).toBe(450) // 437.97 lb/in
    expect(nearestStandardRate(1)).toBe(25) // 5.7 lb/in: never below the softest spring
  })
})
