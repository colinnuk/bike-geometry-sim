/**
 * Springs: wheel loads, spring forces, the sag they settle at and the spring
 * that hits a target sag. Pure, no React. Forces are in N, lengths in mm and
 * coil rates in N/mm (the UI shows lb/in).
 */

/** Gravity (m/s²). */
export const G = 9.81

/** 1 lb/in in N/mm. */
export const LB_PER_IN = 0.175127

/** Coil springs come in 25 lb/in steps. */
export const RATE_STEP = 25

/**
 * The leverage ratio (wheel / shock) along the stroke, ascending in stroke.
 * A fork is 1:1 over its travel.
 */
export type LeverageCurve = readonly { stroke: number; leverageRatio: number }[]

/** A 1:1 curve over `travel` mm: the fork, where wheel and spring move together. */
export function forkCurve(travel: number): LeverageCurve {
  return [
    { stroke: 0, leverageRatio: 1 },
    { stroke: travel, leverageRatio: 1 },
  ]
}

/** The static load (N) on one wheel: rider kg (with kit) × g × that end's bias (0–1). */
export function wheelLoad(riderKg: number, bias: number): number {
  return riderKg * G * bias
}

/** A coil's force (N) at `stroke` mm: rate × stroke, with no preload. */
export function coilForce(rate: number, stroke: number): number {
  return rate * stroke
}

/** The leverage ratio at `stroke`, interpolated linearly through the curve. */
export function leverageAt(curve: LeverageCurve, stroke: number): number {
  const hi = curve.findIndex((p) => p.stroke >= stroke)
  if (hi === 0) return curve[0]!.leverageRatio
  if (hi < 0) return curve.at(-1)!.leverageRatio
  const a = curve[hi - 1]!
  const b = curve[hi]!
  return (
    a.leverageRatio +
    ((stroke - a.stroke) / (b.stroke - a.stroke)) * (b.leverageRatio - a.leverageRatio)
  )
}

/** The force (N) at the wheel: the spring force at `stroke` ÷ the leverage ratio there. */
export function wheelForce(
  spring: (stroke: number) => number,
  curve: LeverageCurve,
  stroke: number,
): number {
  return spring(stroke) / leverageAt(curve, stroke)
}

/**
 * Where the spring settles under the load: `ok` at the stroke where the wheel
 * force meets it, `topOut` (0 mm, 0% sag) when the force already meets it at
 * top-out, or `bottomsOut` (full stroke) when it never does.
 */
export interface Sag {
  status: 'ok' | 'topOut' | 'bottomsOut'
  stroke: number
}

/** Bisection stops below this stroke interval (mm). */
const SAG_TOLERANCE = 1e-9

/**
 * The stroke where `spring` (N at the shock or fork) ÷ leverage equals `load`
 * (N at the wheel): scans the curve's strokes for the first crossing, then bisects.
 */
export function solveSag(
  spring: (stroke: number) => number,
  curve: LeverageCurve,
  load: number,
): Sag {
  const excess = (stroke: number) => wheelForce(spring, curve, stroke) - load
  const strokes = curve.map((p) => p.stroke)
  if (excess(strokes[0]!) >= 0) return { status: 'topOut', stroke: strokes[0]! }
  const hi = strokes.findIndex((s) => excess(s) >= 0)
  if (hi < 0) return { status: 'bottomsOut', stroke: strokes.at(-1)! }
  let a = strokes[hi - 1]!
  let b = strokes[hi]!
  while (b - a > SAG_TOLERANCE) {
    const mid = (a + b) / 2
    if (excess(mid) >= 0) b = mid
    else a = mid
  }
  return { status: 'ok', stroke: (a + b) / 2 }
}

/**
 * The coil rate (N/mm) that sags to `target` mm of stroke under `load`:
 * load × LR(target) / target. None for a 0 mm target.
 */
export function recommendedCoilRate(
  load: number,
  curve: LeverageCurve,
  target: number,
): number | null {
  if (!(target > 0)) return null
  return (load * leverageAt(curve, target)) / target
}

/** The standard coil rate (lb/in, a multiple of 25) nearest `rate` (N/mm). */
export function nearestStandardRate(rate: number): number {
  return Math.max(RATE_STEP, Math.round(rate / LB_PER_IN / RATE_STEP) * RATE_STEP)
}

/** A coil, or an air spring with its chambers. Lengths in mm, spacer volume in cm³. */
export type SpringSpec = CoilSpring | AirSpring

export interface CoilSpring {
  type: 'coil'
}

export interface AirSpring {
  type: 'air'
  pistonDiameter: number
  /** Positive chamber length at top-out, before spacers. */
  positiveLength: number
  /** Negative chamber length at top-out. */
  negativeLength: number
  /** Volume of one spacer (cm³). */
  spacerVolume: number
  spacers: number
  maxSpacers: number
  /** Defaults to 1.3. */
  polytropicIndex?: number
  /** Stroke (mm) where the negative chamber equalises with the positive; defaults to 0. */
  equalisationStroke?: number
}

/** Atmospheric pressure (kPa): gauge + this is absolute. */
export const ATMOSPHERE_KPA = 101.325

/** 1 psi in kPa. */
export const PSI_KPA = 6.894757

/** The polytropic index air springs use unless they say otherwise. */
export const POLYTROPIC_INDEX = 1.3

/** Whether `spring` is coil: the default when a file doesn't give one. */
export function isCoil(spring: SpringSpec | undefined): boolean {
  return spring?.type !== 'air'
}

/**
 * The approximate default air chamber for a shock of `travel` mm stroke, or a
 * fork of `travel` mm travel, with no spacers fitted.
 */
export function defaultAirSpring(end: 'shock' | 'fork', travel: number): AirSpring {
  return end === 'shock'
    ? {
        type: 'air',
        // The spec's approximate 32 mm put heavy riders on short, high-leverage
        // shocks over 350 psi; 36 mm keeps 60–100 kg riders at 100–350 psi.
        pistonDiameter: 36,
        positiveLength: 2.2 * travel + 10,
        negativeLength: 20,
        spacerVolume: 3,
        spacers: 0,
        maxSpacers: 6,
      }
    : {
        type: 'air',
        // The spec's approximate 32 mm put light riders on long-travel forks
        // under 50 psi; 28 mm keeps 60–100 kg riders at a plausible 50–150 psi.
        pistonDiameter: 28,
        positiveLength: travel + 70,
        negativeLength: 40,
        spacerVolume: 8,
        spacers: 0,
        // The 70 mm past full travel holds about 43 cm³, so 6 spacers (48 cm³) wouldn't fit.
        maxSpacers: 4,
      }
}

/** Piston area (mm²). */
export function pistonArea(spring: AirSpring): number {
  return Math.PI * (spring.pistonDiameter / 2) ** 2
}

/**
 * The travel (mm) that squeezes the positive chamber to nothing with every
 * spacer fitted: the stroke or fork travel must stay short of it.
 */
export function airTravelLimit(spring: AirSpring): number {
  return (
    spring.positiveLength - (spring.maxSpacers * spring.spacerVolume * 1000) / pistonArea(spring)
  )
}

/** Positive chamber volume (mm³) at top-out, less the fitted spacers. */
function positiveVolume(spring: AirSpring, spacers = spring.spacers): number {
  return pistonArea(spring) * spring.positiveLength - spacers * spring.spacerVolume * 1000
}

/**
 * Absolute chamber pressures (kPa) at `stroke` mm, set to `gauge` kPa: the
 * positive chamber starts at the set pressure, the negative equalises with it
 * at the equalisation stroke, and both follow P·Vⁿ = constant.
 */
export function airPressures(
  spring: AirSpring,
  gauge: number,
  stroke: number,
): { positive: number; negative: number } {
  const area = pistonArea(spring)
  const n = spring.polytropicIndex ?? POLYTROPIC_INDEX
  const v0 = positiveVolume(spring)
  // A chamber squeezed to nothing (an edit shortened it) pushes without limit.
  const positiveAt = (s: number) =>
    v0 - area * s > 0 ? (gauge + ATMOSPHERE_KPA) * (v0 / (v0 - area * s)) ** n : Infinity
  const negativeVolume = (s: number) => area * (spring.negativeLength + s)
  const e = spring.equalisationStroke ?? 0
  return {
    positive: positiveAt(stroke),
    negative: positiveAt(e) * (negativeVolume(e) / negativeVolume(stroke)) ** n,
  }
}

/** An air spring's force (N) at `stroke` mm, set to `gauge` kPa: (P⁺ − P⁻)·A. */
export function airForce(spring: AirSpring, gauge: number, stroke: number): number {
  const { positive, negative } = airPressures(spring, gauge, stroke)
  // kPa × mm² = 1e-3 N.
  return ((positive - negative) * pistonArea(spring)) / 1000
}

/** Pressure search stops below this interval (kPa). */
const PRESSURE_TOLERANCE = 1e-9
/** No recommendation past this set pressure (kPa, about 14,500 psi): the target can't be reached. */
const MAX_PRESSURE = 100_000

/**
 * The set pressure (gauge kPa) that sags to `target` mm of stroke under
 * `load`, by bisection: more pressure never sags further. None for a 0 mm
 * target, or one no pressure reaches (inside the negative chamber's equalisation stroke).
 */
export function recommendedAirPressure(
  spring: AirSpring,
  load: number,
  curve: LeverageCurve,
  target: number,
): number | null {
  if (!(target > 0)) return null
  // Whether `gauge` holds the wheel at or above the target.
  const holds = (gauge: number) =>
    solveSag((s) => airForce(spring, gauge, s), curve, load).stroke <= target
  let lo = 0
  let hi = 1000
  while (!holds(hi)) {
    if (hi >= MAX_PRESSURE) return null
    hi *= 2
  }
  if (holds(lo)) return lo
  while (hi - lo > PRESSURE_TOLERANCE * Math.max(1, hi)) {
    const mid = (lo + hi) / 2
    if (holds(mid)) hi = mid
    else lo = mid
  }
  return (lo + hi) / 2
}
