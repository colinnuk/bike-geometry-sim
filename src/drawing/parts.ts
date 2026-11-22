/**
 * Pure geometry of the bike's drawn parts: the shock, the wheels and the
 * cockpit. Everything is in the ground-stance frame (mm, y up); `draw` only
 * picks the colours and maps to the screen.
 *
 * The sizes are generic defaults, not per-model dimensions, and none of them
 * are in the bike file.
 */

import type { BikePoints, Point } from '../geometry/solve'

/** A round-capped stroke `width` mm wide from `from` to `to`. */
export interface Bar {
  from: Point
  to: Point
  width: number
}

export interface ShockInput {
  bodyEye: Point
  shaftEye: Point
  /** The damper body runs this far (mm) from its eye towards the shaft eye. */
  bodyLength: number
  eyeToEye: number
  stroke: number
  spring: 'coil' | 'air'
}

export interface ShockParts {
  /** From the body eye, `bodyLength` along the shock. */
  body: Bar
  /** From the end of the body to the shaft eye. */
  shaft: Bar
  /** The piggyback reservoir, alongside the body. */
  reservoir: Bar
  /** A coil: the spring's zig-zag between its two collars; null for air. */
  coil: { collars: [Bar, Bar]; path: Point[]; wire: number } | null
  /** An air can: from the shaft eye over the body; null for a coil. */
  sleeve: Bar | null
}

const SHOCK = {
  body: 30,
  shaft: 14,
  reservoir: 24,
  /** The reservoir's offset (mm) from the body's axis, and its span as shares of the body. */
  reservoirOffset: 30,
  reservoirSpan: [0.12, 0.6],
  /** Active turns between the collars: fixed, so the pitch shrinks with the stroke. */
  coilTurns: 8,
  /** The spring's centre-to-centre diameter and its wire. */
  coilDiameter: 46,
  wire: 7,
  collar: { width: 7, diameter: 58 },
  /** The preload collar's place on the body, as a share of its length from the body eye. */
  preloadShare: 0.3,
  /** The spring retainer and the air can's end (mm) from the shaft eye. */
  eyeClearance: 15,
  sleeve: 42,
  /** How far short of the body eye (share of eye-to-eye − stroke) the air can stops when bottomed out. */
  sleeveShortShare: 0.15,
} as const

const plus = (p: Point, d: Point, k: number): Point => ({ x: p.x + d.x * k, y: p.y + d.y * k })

/** The shock's parts at its current eye positions. */
export function shockParts(shock: ShockInput): ShockParts {
  const { bodyEye, shaftEye, bodyLength } = shock
  const apart = Math.hypot(shaftEye.x - bodyEye.x, shaftEye.y - bodyEye.y)
  // Unit vector along the shock, body eye to shaft eye, and its normal.
  const along =
    apart > 0
      ? { x: (shaftEye.x - bodyEye.x) / apart, y: (shaftEye.y - bodyEye.y) / apart }
      : { x: 1, y: 0 }
  const normal = { x: -along.y, y: along.x }
  const at = (d: number, side = 0) => plus(plus(bodyEye, along, d), normal, side)
  const bodyEnd = at(Math.min(bodyLength, apart))
  const [from, to] = SHOCK.reservoirSpan

  const parts: ShockParts = {
    body: { from: bodyEye, to: bodyEnd, width: SHOCK.body },
    shaft: { from: bodyEnd, to: shaftEye, width: SHOCK.shaft },
    reservoir: {
      from: at(from * bodyLength, SHOCK.reservoirOffset),
      to: at(to * bodyLength, SHOCK.reservoirOffset),
      width: SHOCK.reservoir,
    },
    coil: null,
    sleeve: null,
  }

  if (shock.spring === 'air') {
    // The can is fixed to the shaft eye, so it slides up the body by the stroke used.
    const bottomedOut = shock.eyeToEye - shock.stroke
    const length = (1 - SHOCK.sleeveShortShare) * bottomedOut - SHOCK.eyeClearance
    parts.sleeve = {
      from: at(apart - SHOCK.eyeClearance),
      to: at(apart - SHOCK.eyeClearance - length),
      width: SHOCK.sleeve,
    }
    return parts
  }

  // The spring sits between the preload collar on the body and the retainer at the shaft eye.
  const start = SHOCK.preloadShare * bodyLength
  const end = apart - SHOCK.eyeClearance
  const collar = (d: number): Bar => ({
    from: at(d, -SHOCK.collar.diameter / 2),
    to: at(d, SHOCK.collar.diameter / 2),
    width: SHOCK.collar.width,
  })
  // A zig-zag: one vertex per half turn, alternating sides.
  const halfTurns = 2 * SHOCK.coilTurns
  const path = Array.from({ length: halfTurns + 1 }, (_, i) =>
    at(start + ((end - start) * i) / halfTurns, ((i % 2 ? 1 : -1) * SHOCK.coilDiameter) / 2),
  )
  parts.coil = { collars: [collar(start), collar(end)], path, wire: SHOCK.wire }
  return parts
}

/** A ring stroked `width` mm wide, centred on `radius`. */
export interface Ring {
  radius: number
  width: number
}

export interface WheelParts {
  centre: Point
  /** The tyre's band: from the rim out to the wheel's outer radius. */
  tyre: Ring
  rim: Ring
  hubRadius: number
}

const WHEEL = {
  /** The rim's radial depth (mm) inside the tyre's bead. */
  rimDepth: 22,
  hubRadius: 32,
} as const

/** A wheel of outer radius `radius` (mm) with a `tyreWidth` mm tyre. */
export function wheelParts(centre: Point, radius: number, tyreWidth: number): WheelParts {
  const bead = radius - tyreWidth
  return {
    centre,
    tyre: { radius: radius - tyreWidth / 2, width: tyreWidth },
    rim: { radius: bead - WHEEL.rimDepth / 2, width: WHEEL.rimDepth },
    hubRadius: WHEEL.hubRadius,
  }
}

/** Both wheels of a pose, rear first. */
export function wheelsOf(points: BikePoints): [WheelParts, WheelParts] {
  return [
    wheelParts(points.rearAxle, points.rearRadius, points.rearTyreWidth),
    wheelParts(points.frontAxle, points.frontRadius, points.frontTyreWidth),
  ]
}

export interface CockpitParts {
  /** From the seat tube top, up the seat tube's line. */
  seatpost: Bar
  /** Rear to nose. */
  saddle: Bar
  /** The steerer and spacers above the head tube, up to the top of the stem. */
  steerer: Bar
  /** From the steerer to the bar clamp, square to the steering axis. */
  stem: Bar
  /** The riser bar from the clamp up to the grips, seen side on. */
  bar: Bar
}

const COCKPIT = {
  seatpost: { extension: 220, width: 30 },
  /** The saddle's ends (mm) from the post top, in the frame's own axes (x forward, y up). */
  saddle: { rear: { x: -150, y: 40 }, nose: { x: 115, y: 30 }, width: 18 },
  /** Headset spacers under the stem, and the stem's clamp height. */
  spacers: 20,
  stemClamp: 40,
  stem: { length: 50, width: 34 },
  steererWidth: 30,
  /** The grips (mm) from the bar clamp, in the frame's own axes. */
  bar: { grip: { x: -15, y: 30 }, width: 22 },
} as const

/**
 * The default cockpit and saddle on `points`, following the frame's pitch so
 * they ride with it through the travel.
 */
export function cockpitParts(points: BikePoints): CockpitParts {
  const { bb, seatTubeTop, headTubeTop, headTubeBottom, pitch } = points
  const unit = (from: Point, to: Point) => {
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    return { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
  }
  // The frame's own axes in the stance.
  const forward = { x: Math.cos(pitch), y: Math.sin(pitch) }
  const up = { x: -Math.sin(pitch), y: Math.cos(pitch) }
  const inFrame = (origin: Point, offset: Point) =>
    plus(plus(origin, forward, offset.x), up, offset.y)

  const seatLine = unit(bb, seatTubeTop)
  const postTop = plus(seatTubeTop, seatLine, COCKPIT.seatpost.extension)
  // Up the steering axis, and square to it, forwards.
  const steer = unit(headTubeBottom, headTubeTop)
  const ahead = { x: steer.y, y: -steer.x }
  const stemAt = plus(headTubeTop, steer, COCKPIT.spacers + COCKPIT.stemClamp / 2)
  const clamp = plus(stemAt, ahead, COCKPIT.stem.length)

  return {
    seatpost: { from: seatTubeTop, to: postTop, width: COCKPIT.seatpost.width },
    saddle: {
      from: inFrame(postTop, COCKPIT.saddle.rear),
      to: inFrame(postTop, COCKPIT.saddle.nose),
      width: COCKPIT.saddle.width,
    },
    steerer: {
      from: headTubeTop,
      to: plus(headTubeTop, steer, COCKPIT.spacers + COCKPIT.stemClamp),
      width: COCKPIT.steererWidth,
    },
    stem: { from: stemAt, to: clamp, width: COCKPIT.stem.width },
    bar: { from: clamp, to: inFrame(clamp, COCKPIT.bar.grip), width: COCKPIT.bar.width },
  }
}

/** Every drawn cockpit stroke, for the viewport to fit. */
export function cockpitBars(points: BikePoints): Bar[] {
  return Object.values(cockpitParts(points))
}
