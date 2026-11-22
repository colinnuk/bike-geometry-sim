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
