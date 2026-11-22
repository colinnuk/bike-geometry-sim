/**
 * Pure bike geometry solver. No React, no DOM: safe to reuse from scripts.
 *
 * Frame coordinates: BB at the origin, x forward, y up, mm.
 * Output points are in the ground-stance frame: ground is y = 0, BB at x = 0.
 */
import type { SpringSpec } from '../suspension/springs'

export type Rim = '29' | '27.5' | '26'

/** Bead seat diameter (mm) per rim preset. 700c shares the 29" BSD. */
export const RIM_BSD: Record<Rim, number> = {
  '29': 622,
  '27.5': 584,
  '26': 559,
}

export interface Frame {
  stack: number
  reach: number
  /** Degrees from horizontal. */
  headAngle: number
  /** Degrees from horizontal. */
  seatAngle: number
  headTubeLength: number
  seatTubeLength: number
  chainstayLength: number
  /** BB below the rear axle centre, positive downwards. */
  bbDrop: number
}

export interface Fork {
  /** Measured from the bottom of the head tube plus `lowerHeadsetStack`. */
  axleToCrown: number
  offset: number
  lowerHeadsetStack?: number
  /** Suspension travel (mm); `axleToCrown` is at full extension. Absent for a rigid fork. */
  travel?: number
  /** The fork spring (only with travel); absent means coil. The solver ignores it. */
  spring?: SpringSpec
}

export interface Wheel {
  rim: Rim
  tyreWidth: number
}

export interface Wheels {
  front: Wheel
  rear: Wheel
}

/** Same shape as a library configuration's `frame` + `fork` + `wheels`. */
export interface Geometry {
  frame: Frame
  fork: Fork
  wheels: Wheels
}

export type InputField =
  | keyof Frame
  | Exclude<keyof Fork, 'travel' | 'spring'>
  | 'frontRim'
  | 'frontTyreWidth'
  | 'rearRim'
  | 'rearTyreWidth'

export interface Point {
  x: number
  y: number
}

export interface BikePoints {
  bb: Point
  rearAxle: Point
  frontAxle: Point
  headTubeTop: Point
  headTubeBottom: Point
  crown: Point
  seatTubeTop: Point
  frontRadius: number
  rearRadius: number
  /** Tyre widths (mm): the tyre band's thickness inside each wheel's outer radius. */
  frontTyreWidth: number
  rearTyreWidth: number
  /** The frame's rotation (radians, front up) from the nominal frame into the stance. */
  pitch: number
  frontContact: Point
  rearContact: Point
  /** Fork travel (mm); 0 for a rigid fork. */
  forkTravel: number
  /** Fork compression (mm) from full extension. */
  forkCompression: number
}

export interface Derived {
  wheelbase: number
  frontCentre: number
  trail: number
  bbHeight: number
  effectiveTopTube: number
  headAngle: number
  seatAngle: number
  effectiveHeadAngle: number
  effectiveSeatAngle: number
  /** BB to head-tube top, horizontal, in the ground stance. */
  reach: number
  /** BB to head-tube top, vertical, in the ground stance. */
  stack: number
  /** The frame's own reach, before any pitch. */
  nominalReach: number
  /** The frame's own stack, before any pitch. */
  nominalStack: number
  /** BB to rear axle. */
  chainstayLength: number
  /** Rear axle height above the BB, in the frame: live from the linkage on a suspension bike. */
  bbDrop: number
}

/** Optional suspension state; with none, `solve` uses the frame's static geometry. */
export interface StanceState {
  /** Rear-axle position in the nominal frame, replacing chainstay and BB drop. */
  rearAxle?: Point
  /** Fork compression (mm), shortening axle-to-crown along the steering axis. */
  forkCompression?: number
}

/** Nominal frame → ground stance: rotate by `pitch` (radians, front up), then translate. */
export interface StanceTransform {
  pitch: number
  translation: Point
}

export interface SolveError {
  field: InputField
  message: string
}

export type SolveResult =
  | {
      ok: true
      points: BikePoints
      derived: Derived
      stance: StanceTransform
      /** Maps any nominal-frame point into the ground stance. */
      toStance: (p: Point) => Point
      /** The inverse of `toStance`: a ground-stance point back to the nominal frame. */
      fromStance: (p: Point) => Point
    }
  | { ok: false; error: SolveError }

const RAD = Math.PI / 180

/**
 * The least gap (mm) between the front tyre, with the fork fully extended, and
 * the down tube's centreline or the fork crown. It covers half the drawn down
 * tube plus a little air, so the tyre is never drawn into the frame.
 */
export const FRONT_TYRE_CLEARANCE = 20

export function wheelRadius(wheel: Wheel): number {
  return (RIM_BSD[wheel.rim] + 2 * wheel.tyreWidth) / 2
}

/** Distance from `p` to the segment `a`–`b`. */
function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

function fail(field: InputField, message: string): SolveResult {
  return { ok: false, error: { field, message } }
}

function inputs(geometry: Geometry): [InputField, number][] {
  const { frame, fork, wheels } = geometry
  return [
    ['stack', frame.stack],
    ['reach', frame.reach],
    ['headAngle', frame.headAngle],
    ['seatAngle', frame.seatAngle],
    ['headTubeLength', frame.headTubeLength],
    ['seatTubeLength', frame.seatTubeLength],
    ['chainstayLength', frame.chainstayLength],
    ['bbDrop', frame.bbDrop],
    ['axleToCrown', fork.axleToCrown],
    ['offset', fork.offset],
    ['lowerHeadsetStack', fork.lowerHeadsetStack ?? 0],
    ['frontTyreWidth', wheels.front.tyreWidth],
    ['rearTyreWidth', wheels.rear.tyreWidth],
  ]
}

export function solve(geometry: Geometry, state: StanceState = {}): SolveResult {
  try {
    return solveUnchecked(geometry, state)
  } catch {
    return fail('headAngle', 'Geometry could not be solved.')
  }
}

function solveUnchecked(geometry: Geometry, state: StanceState): SolveResult {
  for (const [field, value] of inputs(geometry)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return fail(field, 'Must be a finite number.')
    }
  }
  if (!(geometry.wheels.front.rim in RIM_BSD)) return fail('frontRim', 'Unknown rim size.')
  if (!(geometry.wheels.rear.rim in RIM_BSD)) return fail('rearRim', 'Unknown rim size.')
  const compression = state.forkCompression ?? 0
  if (!Number.isFinite(compression)) return fail('axleToCrown', 'Must be a finite number.')
  if (state.rearAxle && ![state.rearAxle.x, state.rearAxle.y].every(Number.isFinite)) {
    return fail('chainstayLength', 'Rear axle position must be finite.')
  }

  const { frame, fork, wheels } = geometry
  const cs = frame.chainstayLength
  const drop = frame.bbDrop
  if (!state.rearAxle && cs <= Math.abs(drop)) {
    return fail('chainstayLength', 'Chainstay must be longer than the BB drop.')
  }

  const ha = frame.headAngle * RAD
  const sa = frame.seatAngle * RAD
  const steer: Point = { x: Math.cos(ha), y: -Math.sin(ha) }
  const forward: Point = { x: Math.sin(ha), y: Math.cos(ha) }
  const along = (p: Point, dir: Point, d: number): Point => ({
    x: p.x + dir.x * d,
    y: p.y + dir.y * d,
  })

  // Nominal frame coordinates.
  const bb: Point = { x: 0, y: 0 }
  const rearAxle: Point = state.rearAxle ?? { x: -Math.sqrt(cs * cs - drop * drop), y: drop }
  const headTubeTop: Point = { x: frame.reach, y: frame.stack }
  const headTubeBottom = along(headTubeTop, steer, frame.headTubeLength)
  const crown = along(headTubeBottom, steer, fork.lowerHeadsetStack ?? 0)
  const frontAxle = along(along(crown, steer, fork.axleToCrown - compression), forward, fork.offset)
  const seatTubeTop: Point = {
    x: -frame.seatTubeLength * Math.cos(sa),
    y: frame.seatTubeLength * Math.sin(sa),
  }

  const frontRadius = wheelRadius(wheels.front)
  const rearRadius = wheelRadius(wheels.rear)

  // The front tyre must clear the crown and the down tube with the fork fully
  // extended. It depends on the geometry alone, not on the suspension state.
  const extendedAxle = along(along(crown, steer, fork.axleToCrown), forward, fork.offset)
  const tyreReach = frontRadius + FRONT_TYRE_CLEARANCE
  if (Math.hypot(extendedAxle.x - crown.x, extendedAxle.y - crown.y) < tyreReach) {
    return fail('axleToCrown', 'The front tyre hits the fork crown.')
  }
  if (distanceToSegment(extendedAxle, bb, headTubeBottom) < tyreReach) {
    return fail('axleToCrown', 'The front tyre hits the down tube.')
  }

  // Ground stance: rotate about the rear axle so the front axle sits
  // (R_front − R_rear) above it, then drop the ground to y = 0.
  const vx = frontAxle.x - rearAxle.x
  const vy = frontAxle.y - rearAxle.y
  const axleDistance = Math.hypot(vx, vy)
  const rise = frontRadius - rearRadius
  if (axleDistance <= Math.abs(rise)) {
    return fail(
      'chainstayLength',
      'The axles are too close together for these wheel sizes to both touch the ground.',
    )
  }
  const pitch = Math.asin(rise / axleDistance) - Math.atan2(vy, vx)
  const cos = Math.cos(pitch)
  const sin = Math.sin(pitch)
  const rotate = (p: Point): Point => ({ x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos })
  // The BB (the nominal origin) lands at x = 0 and the rear axle at y = R_rear.
  const translation: Point = { x: 0, y: rearRadius - rotate(rearAxle).y }
  const toStance = (p: Point): Point => {
    const r = rotate(p)
    return { x: r.x + translation.x, y: r.y + translation.y }
  }
  const fromStance = (p: Point): Point => {
    const x = p.x - translation.x
    const y = p.y - translation.y
    return { x: x * cos + y * sin, y: -x * sin + y * cos }
  }
  const points: BikePoints = {
    bb: toStance(bb),
    rearAxle: toStance(rearAxle),
    frontAxle: toStance(frontAxle),
    headTubeTop: toStance(headTubeTop),
    headTubeBottom: toStance(headTubeBottom),
    crown: toStance(crown),
    seatTubeTop: toStance(seatTubeTop),
    frontRadius,
    rearRadius,
    frontTyreWidth: wheels.front.tyreWidth,
    rearTyreWidth: wheels.rear.tyreWidth,
    pitch,
    frontContact: { x: 0, y: 0 },
    rearContact: { x: 0, y: 0 },
    forkTravel: fork.travel ?? 0,
    forkCompression: compression,
  }
  points.frontContact = { x: points.frontAxle.x, y: 0 }
  points.rearContact = { x: points.rearAxle.x, y: 0 }

  // A positive pitch lifts the front, slackening both angles.
  const pitchDeg = pitch / RAD
  const effectiveHeadAngle = frame.headAngle - pitchDeg
  const effectiveSeatAngle = frame.seatAngle - pitchDeg

  // Trail: where the steering axis meets the ground, minus the front contact x.
  const eha = effectiveHeadAngle * RAD
  const steerGroundX = points.headTubeTop.x + points.headTubeTop.y / Math.tan(eha)

  const derived: Derived = {
    wheelbase: points.frontAxle.x - points.rearAxle.x,
    frontCentre: points.frontAxle.x - points.bb.x,
    trail: steerGroundX - points.frontContact.x,
    bbHeight: points.bb.y,
    effectiveTopTube: frame.reach + frame.stack / Math.tan(sa),
    headAngle: frame.headAngle,
    seatAngle: frame.seatAngle,
    effectiveHeadAngle,
    effectiveSeatAngle,
    reach: points.headTubeTop.x - points.bb.x,
    stack: points.headTubeTop.y - points.bb.y,
    nominalReach: frame.reach,
    nominalStack: frame.stack,
    chainstayLength: Math.hypot(rearAxle.x - bb.x, rearAxle.y - bb.y),
    bbDrop: rearAxle.y - bb.y,
  }

  if (!Number.isFinite(derived.effectiveTopTube)) {
    return fail('seatAngle', 'Seat angle gives no solution.')
  }
  const outputs = [
    ...Object.values(derived),
    ...Object.values(points).flatMap((v: Point | number) =>
      typeof v === 'number' ? [v] : [v.x, v.y],
    ),
  ]
  if (!outputs.every(Number.isFinite)) {
    return fail('headAngle', 'Geometry gives no finite solution.')
  }

  return { ok: true, points, derived, stance: { pitch, translation }, toStance, fromStance }
}
