import {
  ATMOSPHERE_KPA,
  PSI_KPA,
  airForce,
  airPressures,
  defaultAirSpring,
  forkCurve,
  recommendedAirPressure,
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

describe('air spring', () => {
  // A 60 mm stroke shock with the default chamber, 200 psi.
  const shock = defaultAirSpring('shock', 60)
  const area = Math.PI * 18 ** 2
  const gauge = 200 * PSI_KPA

  it('is at the set pressure at top-out', () => {
    expect(airPressures(shock, gauge, 0).positive).toBeCloseTo(gauge + ATMOSPHERE_KPA, 9)
  })

  it('keeps P·Vⁿ constant in the positive chamber along the stroke', () => {
    const volume = (s: number) =>
      area * shock.positiveLength - shock.spacers * shock.spacerVolume * 1000 - area * s
    const constant = (s: number) => airPressures(shock, gauge, s).positive * volume(s) ** 1.3
    expect(constant(20)).toBeCloseTo(constant(0), 3)
    expect(constant(60)).toBeCloseTo(constant(0), 3)
  })

  it('equalises the negative chamber at the equalisation stroke', () => {
    const at = (s: number) => airPressures({ ...shock, equalisationStroke: 5 }, gauge, s)
    expect(at(5).negative).toBeCloseTo(at(5).positive, 9)
    expect(airForce({ ...shock, equalisationStroke: 5 }, gauge, 5)).toBeCloseTo(0, 9)
  })

  it('pushes (P⁺ − P⁻)·A', () => {
    const { positive, negative } = airPressures(shock, gauge, 20)
    // kPa × mm² = 1e-3 N.
    expect(airForce(shock, gauge, 20)).toBeCloseTo(((positive - negative) * area) / 1000, 9)
    expect(airForce(shock, gauge, 0)).toBeCloseTo(0, 9)
  })

  it('pushes harder at the end of the stroke with more spacers', () => {
    const spaced = { ...shock, spacers: 3 }
    expect(airForce(spaced, gauge, 60)).toBeGreaterThan(airForce(shock, gauge, 60))
  })

  it('recommends a pressure that reproduces the target sag', () => {
    const curve: LeverageCurve = Array.from({ length: 121 }, (_, i) => ({
      stroke: i / 2,
      leverageRatio: 3 - i / 2 / 60,
    }))
    const pressure = recommendedAirPressure(shock, 470.88, curve, 18)!
    const sag = solveSag((s) => airForce(shock, pressure, s), curve, 470.88)
    expect(sag.status).toBe('ok')
    expect(sag.stroke).toBeCloseTo(18, 4)
  })

  it('has no recommendation for a 0 mm target', () => {
    expect(recommendedAirPressure(shock, 470.88, constant(2.5, 60), 0)).toBeNull()
  })

  it('has no recommendation, rather than searching forever, for a target inside the negative-chamber equalisation', () => {
    // Below the equalisation stroke the negative chamber wins at any pressure.
    const equalised = { ...shock, equalisationStroke: 5 }
    expect(recommendedAirPressure(equalised, 470.88, constant(2.5, 60), 1)).toBeNull()
  })

  it('keeps every default chamber deep enough for the full travel with all spacers fitted', () => {
    for (const [end, travel] of [
      ['shock', 45],
      ['shock', 75],
      ['fork', 100],
      ['fork', 130],
      ['fork', 200],
    ] as const) {
      const spring = defaultAirSpring(end, travel)
      const full = { ...spring, spacers: spring.maxSpacers }
      expect(Number.isFinite(airForce(full, 700, travel)), `${end} ${travel} mm`).toBe(true)
    }
  })

  it('recommends plausible pressures for a 60–100 kg rider with the default chambers', () => {
    for (const kg of [60, 80, 100]) {
      // Shocks: 50–65 mm of stroke at a typical 2.3–2.8 leverage ratio, 30% sag.
      for (const [stroke, ratio] of [
        [50, 2.8],
        [60, 2.5],
        [65, 2.3],
      ] as const) {
        const psi =
          recommendedAirPressure(
            defaultAirSpring('shock', stroke),
            wheelLoad(kg, 0.6),
            constant(ratio, stroke),
            0.3 * stroke,
          )! / PSI_KPA
        expect(psi, `${kg} kg, ${stroke} mm shock`).toBeGreaterThanOrEqual(100)
        expect(psi, `${kg} kg, ${stroke} mm shock`).toBeLessThanOrEqual(350)
      }
      // Forks: 100–180 mm of travel, 1:1, 20% sag.
      for (const travel of [100, 150, 180]) {
        const psi =
          recommendedAirPressure(
            defaultAirSpring('fork', travel),
            wheelLoad(kg, 0.4),
            forkCurve(travel),
            0.2 * travel,
          )! / PSI_KPA
        expect(psi, `${kg} kg, ${travel} mm fork`).toBeGreaterThanOrEqual(50)
        expect(psi, `${kg} kg, ${travel} mm fork`).toBeLessThanOrEqual(150)
      }
    }
  })
})
