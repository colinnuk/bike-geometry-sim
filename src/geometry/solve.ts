/**
 * Pure bike geometry solver. No React, no DOM: safe to reuse from scripts.
 *
 * Frame coordinates: BB at the origin, x forward, y up, mm.
 * Output points are in the ground-stance frame: ground is y = 0, BB at x = 0.
 */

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
  keyof Frame | keyof Fork | 'frontRim' | 'frontTyreWidth' | 'rearRim' | 'rearTyreWidth'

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
  frontContact: Point
  rearContact: Point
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
}

export interface SolveError {
  field: InputField
  message: string
}

export type SolveResult =
  { ok: true; points: BikePoints; derived: Derived } | { ok: false; error: SolveError }

const RAD = Math.PI / 180

export function wheelRadius(wheel: Wheel): number {
  return (RIM_BSD[wheel.rim] + 2 * wheel.tyreWidth) / 2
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

export function solve(geometry: Geometry): SolveResult {
  try {
    return solveUnchecked(geometry)
  } catch {
    return fail('headAngle', 'Geometry could not be solved.')
  }
}

function solveUnchecked(geometry: Geometry): SolveResult {
  for (const [field, value] of inputs(geometry)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return fail(field, 'Must be a finite number.')
    }
  }
  if (!(geometry.wheels.front.rim in RIM_BSD)) return fail('frontRim', 'Unknown rim size.')
  if (!(geometry.wheels.rear.rim in RIM_BSD)) return fail('rearRim', 'Unknown rim size.')

  const { frame, fork, wheels } = geometry
  const cs = frame.chainstayLength
  const drop = frame.bbDrop
  if (cs <= Math.abs(drop)) {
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
  const rearAxle: Point = { x: -Math.sqrt(cs * cs - drop * drop), y: drop }
  const headTubeTop: Point = { x: frame.reach, y: frame.stack }
  const headTubeBottom = along(headTubeTop, steer, frame.headTubeLength)
  const crown = along(headTubeBottom, steer, fork.lowerHeadsetStack ?? 0)
  const frontAxle = along(along(crown, steer, fork.axleToCrown), forward, fork.offset)
  const seatTubeTop: Point = {
    x: -frame.seatTubeLength * Math.cos(sa),
    y: frame.seatTubeLength * Math.sin(sa),
  }

  // Ground stance: rotate about the rear axle so the front axle sits
  // (R_front − R_rear) above it, then drop the ground to y = 0.
  const frontRadius = wheelRadius(wheels.front)
  const rearRadius = wheelRadius(wheels.rear)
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
  const toStance = (p: Point): Point => {
    const dx = p.x - rearAxle.x
    const dy = p.y - rearAxle.y
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos + rearRadius }
  }
  const raw = {
    bb: toStance(bb),
    rearAxle: toStance(rearAxle),
    frontAxle: toStance(frontAxle),
    headTubeTop: toStance(headTubeTop),
    headTubeBottom: toStance(headTubeBottom),
    crown: toStance(crown),
    seatTubeTop: toStance(seatTubeTop),
  }
  const shift = (p: Point): Point => ({ x: p.x - raw.bb.x, y: p.y })
  const points: BikePoints = {
    bb: shift(raw.bb),
    rearAxle: shift(raw.rearAxle),
    frontAxle: shift(raw.frontAxle),
    headTubeTop: shift(raw.headTubeTop),
    headTubeBottom: shift(raw.headTubeBottom),
    crown: shift(raw.crown),
    seatTubeTop: shift(raw.seatTubeTop),
    frontRadius,
    rearRadius,
    frontContact: { x: 0, y: 0 },
    rearContact: { x: 0, y: 0 },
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

  return { ok: true, points, derived }
}
