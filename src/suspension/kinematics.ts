/**
 * Pure planar kinematics for a full-suspension linkage: rigid bodies joined by
 * revolute pivots, driven by the shock length. No React, no DOM: safe to reuse
 * from scripts. Never throws; failures come back as `{ ok: false, error }`.
 *
 * Nominal frame (BB at the origin, x forward, y up, mm). Point coordinates in
 * the file describe the bike at top-out; the solver re-assembles the linkage
 * at shock length = eyeToEye and sweeps it to eyeToEye − stroke.
 *
 * Unknowns are each moving body's pose relative to its reference pose, as a
 * translation of its centroid and a rotation about it. Constraints are: shared
 * points coincide, and the distance between the shock eyes equals the target.
 */
import { FRAME_BODY, type Point, type Suspension } from '../library/bikeSchema.ts'

/** Largest shock-stroke step in a sweep (mm). */
export const MAX_STEP = 0.5
/** Newton tolerance on every constraint (mm). */
const TOLERANCE = 1e-6
const MAX_ITERATIONS = 50
/** A body rotating further than this in one step is treated as a branch flip. */
const MAX_STEP_ROTATION = (5 * Math.PI) / 180
/** |ω| (rad per mm of stroke) below which a body is translating: its IC is at infinity. */
const TRANSLATION_OMEGA = 1e-9

/** Rigid transform from reference to current coordinates: world = R(angle)·ref + (dx, dy). */
export interface BodyPose {
  angle: number
  dx: number
  dy: number
}

/**
 * Instant centre of a body relative to the frame. At infinity for a body that
 * is purely translating: lines through it then run along `direction`.
 */
export type InstantCentre =
  { kind: 'point'; x: number; y: number } | { kind: 'infinite'; direction: Point }

export interface LinkagePose {
  /** Shock stroke from top-out (mm). */
  stroke: number
  /** Every body, including the frame (identity). */
  poses: Record<string, BodyPose>
  /** Every point, in the nominal frame. */
  points: Record<string, Point>
  rearAxle: Point
  /** Vertical rear-axle displacement from top-out (mm). */
  wheelTravel: number
}

export interface SuspensionSample extends LinkagePose {
  /** d(wheel travel) / d(stroke). */
  leverageRatio: number
  /** d(rear axle) / d(stroke), in the nominal frame. */
  axleVelocity: Point
  /** Relative to the frame; null when the body is the frame or doesn't move. */
  instantCentres: { axle: InstantCentre | null; caliper: InstantCentre | null }
}

export interface Sweep {
  samples: SuspensionSample[]
}

export interface KinematicsError {
  kind: 'reference' | 'mobility' | 'assembly' | 'branch'
  /** The point, body or constraint at fault ("shock" for the shock, "linkage" for mobility). */
  culprit: string
  /** Stroke (mm) at which it failed. */
  stroke: number
  message: string
}

export type SweepResult = { ok: true; sweep: Sweep } | { ok: false; error: KinematicsError }
export type PoseResult = { ok: true; pose: LinkagePose } | { ok: false; error: KinematicsError }

interface MovingBody {
  id: string
  centroid: Point
}

/** A pivot: `point` must sit at the same place on bodies a and b (-1 = frame). */
interface Joint {
  point: string
  a: number
  b: number
}

interface Model {
  suspension: Suspension
  moving: MovingBody[]
  /** Moving body index that positions each point; -1 for the frame or no body. */
  owner: Map<string, number>
  joints: Joint[]
  axleBody: number
  caliperBody: number
}

type Prepared = { ok: true; model: Model } | { ok: false; error: KinematicsError }
type Solved = { ok: true; q: number[] } | { ok: false; culprit: string }

const fmt = (stroke: number) => `${Number(stroke.toFixed(1))} mm`

function prepare(suspension: Suspension): Prepared {
  const { points, bodies, shock, rearAxle } = suspension
  const fail = (kind: KinematicsError['kind'], culprit: string, message: string): Prepared => ({
    ok: false,
    error: { kind, culprit, stroke: 0, message },
  })

  const referenced = [...bodies.flatMap((b) => b.points), shock.bodyEye, shock.shaftEye, rearAxle]
  const unknown = referenced.find((p) => !Object.hasOwn(points, p))
  if (unknown !== undefined) return fail('reference', unknown, `Unknown point "${unknown}"`)

  const moving: MovingBody[] = bodies
    .filter((b) => b.id !== FRAME_BODY)
    .map((b) => ({
      id: b.id,
      centroid: {
        x: b.points.reduce((sum, p) => sum + points[p]!.x, 0) / b.points.length,
        y: b.points.reduce((sum, p) => sum + points[p]!.y, 0) / b.points.length,
      },
    }))
  const indexOf = (id: string) => moving.findIndex((b) => b.id === id)

  const owner = new Map<string, number>()
  const joints: Joint[] = []
  for (const point of Object.keys(points)) {
    const on = bodies.filter((b) => b.points.includes(point)).map((b) => indexOf(b.id))
    // Frame (-1) first, so a pivot on the frame is positioned by the frame.
    on.sort((a, b) => a - b)
    owner.set(point, on[0] ?? -1)
    for (let i = 1; i < on.length; i++) joints.push({ point, a: on[i - 1]!, b: on[i]! })
  }

  const dof = 3 * moving.length - 2 * joints.length
  if (dof !== 1) {
    return fail(
      'mobility',
      'linkage',
      `Linkage has ${dof} degrees of freedom without the shock; expected 1 ` +
        `(3 × ${moving.length} moving bodies − 2 × ${joints.length} pivot joints)`,
    )
  }

  for (const eye of [shock.bodyEye, shock.shaftEye]) {
    if (owner.get(eye) === -1 && !bodies.some((b) => b.points.includes(eye))) {
      return fail('reference', eye, `Shock eye "${eye}" is not on any body`)
    }
  }

  return {
    ok: true,
    model: {
      suspension,
      moving,
      owner,
      joints,
      axleBody: owner.get(rearAxle)!,
      caliperBody: indexOf(suspension.caliperBody),
    },
  }
}

/** World position of `point` on moving body `body` (or the frame, -1), and its derivative wrt that body's unknowns. */
function place(model: Model, q: number[], body: number, point: string) {
  const ref = model.suspension.points[point]!
  if (body < 0) return { x: ref.x, y: ref.y, dTheta: { x: 0, y: 0 } }
  const c = model.moving[body]!.centroid
  const [tx, ty, th] = [q[3 * body]!, q[3 * body + 1]!, q[3 * body + 2]!]
  const cos = Math.cos(th)
  const sin = Math.sin(th)
  const rx = cos * (ref.x - c.x) - sin * (ref.y - c.y)
  const ry = sin * (ref.x - c.x) + cos * (ref.y - c.y)
  return { x: c.x + tx + rx, y: c.y + ty + ry, dTheta: { x: -ry, y: rx } }
}

function pointAt(model: Model, q: number[], point: string): Point {
  const { x, y } = place(model, q, model.owner.get(point) ?? -1, point)
  return { x, y }
}

/** Residuals and Jacobian. Rows: 2 per joint, then the shock. Labels name each row's culprit. */
function constraints(model: Model, q: number[], shockLength: number) {
  const n = q.length
  const f: number[] = []
  const J: number[][] = []
  const labels: string[] = []

  const addPointRows = (body: number, point: string, sign: number, rx: number[], ry: number[]) => {
    if (body < 0) return
    const p = place(model, q, body, point)
    rx[3 * body] = (rx[3 * body] ?? 0) + sign
    ry[3 * body + 1] = (ry[3 * body + 1] ?? 0) + sign
    rx[3 * body + 2] = (rx[3 * body + 2] ?? 0) + sign * p.dTheta.x
    ry[3 * body + 2] = (ry[3 * body + 2] ?? 0) + sign * p.dTheta.y
  }

  for (const { point, a, b } of model.joints) {
    const pa = place(model, q, a, point)
    const pb = place(model, q, b, point)
    const rx = new Array<number>(n).fill(0)
    const ry = new Array<number>(n).fill(0)
    addPointRows(a, point, 1, rx, ry)
    addPointRows(b, point, -1, rx, ry)
    f.push(pa.x - pb.x, pa.y - pb.y)
    J.push(rx, ry)
    labels.push(point, point)
  }

  const { bodyEye, shaftEye } = model.suspension.shock
  const ba = model.owner.get(bodyEye)!
  const bb = model.owner.get(shaftEye)!
  const ea = place(model, q, ba, bodyEye)
  const eb = place(model, q, bb, shaftEye)
  const dx = ea.x - eb.x
  const dy = ea.y - eb.y
  const len = Math.hypot(dx, dy)
  const ux = len > 0 ? dx / len : 0
  const uy = len > 0 ? dy / len : 0
  const row = new Array<number>(n).fill(0)
  const addEye = (body: number, dTheta: Point, sign: number) => {
    if (body < 0) return
    row[3 * body] = row[3 * body]! + sign * ux
    row[3 * body + 1] = row[3 * body + 1]! + sign * uy
    row[3 * body + 2] = row[3 * body + 2]! + sign * (ux * dTheta.x + uy * dTheta.y)
  }
  addEye(ba, ea.dTheta, 1)
  addEye(bb, eb.dTheta, -1)
  f.push(len - shockLength)
  J.push(row)
  labels.push('shock')

  return { f, J, labels }
}

/** Solves A·x = b by Gaussian elimination with partial pivoting; null when singular. */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]!])
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r]![col]!) > Math.abs(M[pivot]![col]!)) pivot = r
    }
    if (Math.abs(M[pivot]![col]!) < 1e-12) return null
    ;[M[col], M[pivot]] = [M[pivot]!, M[col]!]
    for (let r = col + 1; r < n; r++) {
      const k = M[r]![col]! / M[col]![col]!
      for (let c = col; c <= n; c++) M[r]![c] = M[r]![c]! - k * M[col]![c]!
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let sum = M[r]![n]!
    for (let c = r + 1; c < n; c++) sum -= M[r]![c]! * x[c]!
    x[r] = sum / M[r]![r]!
  }
  return x
}

/**
 * Who to blame when Newton fails from `start`: the pivot that is furthest
 * apart there, or the shock when every pivot already holds (the linkage can't
 * reach the target length). Residuals of later iterates aren't used: they
 * trade pivot error for shock error and would blame an innocent pivot.
 */
function culpritAt(model: Model, start: number[], shockLength: number): string {
  const { f, labels } = constraints(model, start, shockLength)
  let at = -1
  f.forEach((v, i) => {
    if (
      labels[i] !== 'shock' &&
      Math.abs(v) >= TOLERANCE &&
      (at < 0 || Math.abs(v) > Math.abs(f[at]!))
    )
      at = i
  })
  return at < 0 ? 'shock' : labels[at]!
}

function newton(model: Model, start: number[], shockLength: number): Solved {
  const q = [...start]
  const fail = (): Solved => ({ ok: false, culprit: culpritAt(model, start, shockLength) })
  for (let i = 0; ; i++) {
    const { f, J } = constraints(model, q, shockLength)
    if (f.every((v) => Math.abs(v) < TOLERANCE)) return { ok: true, q }
    if (i === MAX_ITERATIONS) return fail()
    const norm = Math.hypot(...f)
    const step = solveLinear(
      J,
      f.map((v) => -v),
    )
    if (!step || !step.every(Number.isFinite)) return fail()
    // Backtrack while the full step makes things worse, so iterates stay near the linkage.
    let scale = 1
    const trial = () => q.map((v, k) => v + scale * step[k]!)
    while (scale > 1e-3 && Math.hypot(...constraints(model, trial(), shockLength).f) > norm) {
      scale /= 2
    }
    trial().forEach((v, k) => (q[k] = v))
  }
}

function assemblyError(stroke: number, culprit: string): KinematicsError {
  const where = culprit === 'shock' ? 'the shock' : `pivot "${culprit}"`
  return {
    kind: 'assembly',
    culprit,
    stroke,
    message: `Linkage does not assemble at stroke ${fmt(stroke)} (fails at ${where})`,
  }
}

function poseOf(model: Model, q: number[], stroke: number, topOutAxleY: number): LinkagePose {
  const poses: Record<string, BodyPose> = { [FRAME_BODY]: { angle: 0, dx: 0, dy: 0 } }
  model.moving.forEach(({ id, centroid: c }, i) => {
    const angle = q[3 * i + 2]!
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    poses[id] = {
      angle,
      dx: c.x + q[3 * i]! - (cos * c.x - sin * c.y),
      dy: c.y + q[3 * i + 1]! - (sin * c.x + cos * c.y),
    }
  })
  const points: Record<string, Point> = {}
  for (const point of Object.keys(model.suspension.points)) points[point] = pointAt(model, q, point)
  const rearAxle = points[model.suspension.rearAxle]!
  return { stroke, poses, points, rearAxle, wheelTravel: rearAxle.y - topOutAxleY }
}

/** Unknowns that reproduce a reported pose (the inverse of `poseOf`). */
function unknownsOf(model: Model, pose: LinkagePose): number[] {
  return model.moving.flatMap(({ id, centroid: c }) => {
    const { angle, dx, dy } = pose.poses[id]!
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    return [dx + cos * c.x - sin * c.y - c.x, dy + sin * c.x + cos * c.y - c.y, angle]
  })
}

/** d(unknowns)/d(stroke) at a solved pose: J·v = −∂f/∂s, and only the shock row depends on s. */
function velocity(model: Model, q: number[], shockLength: number): number[] | null {
  const { J } = constraints(model, q, shockLength)
  const rhs = new Array<number>(J.length).fill(0)
  rhs[J.length - 1] = -1
  return solveLinear(J, rhs)
}

function instantCentre(model: Model, q: number[], v: number[], body: number): InstantCentre | null {
  if (body < 0) return null
  const c = model.moving[body]!.centroid
  const [vx, vy, omega] = [v[3 * body]!, v[3 * body + 1]!, v[3 * body + 2]!]
  if (Math.abs(omega) < TRANSLATION_OMEGA) {
    const speed = Math.hypot(vx, vy)
    return speed > 0 ? { kind: 'infinite', direction: { x: -vy / speed, y: vx / speed } } : null
  }
  // The centroid moves with (vx, vy); the point with zero velocity is offset by ω⁻¹·perp⁻¹(v).
  return {
    kind: 'point',
    x: c.x + q[3 * body]! - vy / omega,
    y: c.y + q[3 * body + 1]! + vx / omega,
  }
}

/**
 * Assembles the linkage at top-out and drives the shock through its stroke in
 * steps of at most `MAX_STEP`, warm-starting Newton from the previous step.
 */
export function sweepSuspension(suspension: Suspension): SweepResult {
  const prepared = prepare(suspension)
  if (!prepared.ok) return prepared
  const { model } = prepared
  const { eyeToEye, stroke } = suspension.shock

  const steps = Math.max(1, Math.ceil(stroke / MAX_STEP - 1e-9))
  const strokes = Array.from({ length: steps + 1 }, (_, i) =>
    i === steps ? stroke : (stroke * i) / steps,
  )

  const solved: number[][] = []
  let q = new Array<number>(3 * model.moving.length).fill(0)
  for (const s of strokes) {
    const result = newton(model, q, eyeToEye - s)
    if (!result.ok) return { ok: false, error: assemblyError(s, result.culprit) }
    if (solved.length > 0) {
      const flipped = model.moving.findIndex(
        (_, i) => Math.abs(result.q[3 * i + 2]! - q[3 * i + 2]!) > MAX_STEP_ROTATION,
      )
      if (flipped !== -1) {
        const id = model.moving[flipped]!.id
        const degrees = (Math.abs(result.q[3 * flipped + 2]! - q[3 * flipped + 2]!) * 180) / Math.PI
        return {
          ok: false,
          error: {
            kind: 'branch',
            culprit: id,
            stroke: s,
            message:
              `Body "${id}" rotates ${degrees.toFixed(1)}° in one step at stroke ${fmt(s)} ` +
              '(branch flip or toggle)',
          },
        }
      }
    }
    q = result.q
    solved.push(q)
  }

  const topOutAxleY = pointAt(model, solved[0]!, suspension.rearAxle).y
  const poses = solved.map((qs, i) => poseOf(model, qs, strokes[i]!, topOutAxleY))

  const samples: SuspensionSample[] = []
  for (let i = 0; i < poses.length; i++) {
    const v = velocity(model, solved[i]!, eyeToEye - strokes[i]!)
    if (!v) return { ok: false, error: assemblyError(strokes[i]!, 'linkage') }
    const lo = Math.max(0, i - 1)
    const hi = Math.min(poses.length - 1, i + 1)
    const axle = place(model, solved[i]!, model.axleBody, suspension.rearAxle)
    const b = model.axleBody
    samples.push({
      ...poses[i]!,
      leverageRatio:
        (poses[hi]!.wheelTravel - poses[lo]!.wheelTravel) / (strokes[hi]! - strokes[lo]!),
      axleVelocity: {
        x: v[3 * b]! + v[3 * b + 2]! * axle.dTheta.x,
        y: v[3 * b + 1]! + v[3 * b + 2]! * axle.dTheta.y,
      },
      instantCentres: {
        axle: instantCentre(model, solved[i]!, v, model.axleBody),
        caliper: instantCentre(model, solved[i]!, v, model.caliperBody),
      },
    })
  }
  return { ok: true, sweep: { samples } }
}

/** Chip id → position id. A chip that's missing, or names no position, is at its default. */
export type ChipSelection = Record<string, string>

/** Every chip at its default position: the reference state. */
export function defaultChips(suspension: Suspension): ChipSelection {
  return Object.fromEntries((suspension.chips ?? []).map((chip) => [chip.id, chip.default]))
}

/** Every combination of chip positions, in file order, starting with every chip at its default. */
export function chipCombinations(suspension: Suspension): ChipSelection[] {
  return (suspension.chips ?? []).reduce<ChipSelection[]>(
    (combinations, chip) => {
      const ids = [
        chip.default,
        ...chip.positions.map((p) => p.id).filter((id) => id !== chip.default),
      ]
      return combinations.flatMap((combination) =>
        ids.map((id) => ({ ...combination, [chip.id]: id })),
      )
    },
    [{}],
  )
}

/** The most chip combinations the app sweeps and overlays; above it, only the active one. */
export const CHIP_CAP = 16

/** How many chip combinations there are: the product of the position counts. */
export function chipCombinationCount(suspension: Suspension): number {
  return (suspension.chips ?? []).reduce((count, chip) => count * chip.positions.length, 1)
}

/** Every point some chip position overrides, in file order. */
export function chipMovedPoints(suspension: Suspension): string[] {
  const moved = new Set(
    (suspension.chips ?? []).flatMap((chip) =>
      chip.positions.flatMap((p) => Object.keys(p.points)),
    ),
  )
  return Object.keys(suspension.points).filter((point) => moved.has(point))
}

function positionOf(chip: NonNullable<Suspension['chips']>[number], selection: ChipSelection) {
  const id = selection[chip.id]
  return (
    chip.positions.find((p) => p.id === id) ?? chip.positions.find((p) => p.id === chip.default)
  )
}

/**
 * A full selection for this linkage's chips, in file order: each chip's
 * selected position when it exists, otherwise its default.
 */
export function resolveChips(suspension: Suspension, selection: ChipSelection): ChipSelection {
  return Object.fromEntries(
    (suspension.chips ?? []).map((chip) => [chip.id, positionOf(chip, selection)!.id]),
  )
}

/** Names a combination by its chip positions, e.g. "Shock mount: High, Axle: Short". */
export function chipCombinationLabel(suspension: Suspension, selection: ChipSelection): string {
  return (suspension.chips ?? [])
    .map((chip) => `${chip.label}: ${positionOf(chip, selection)?.label ?? chip.default}`)
    .join(', ')
}

/**
 * The linkage with the selected chip positions' point overrides applied. An
 * override moves the point on every body that shares it; sweeping the result
 * re-assembles the linkage at eyeToEye from the reference pose, giving that
 * combination's top-out pose.
 */
export function withChips(suspension: Suspension, selection: ChipSelection): Suspension {
  const overrides = (suspension.chips ?? []).map((chip) => positionOf(chip, selection)?.points)
  return { ...suspension, points: Object.assign({}, suspension.points, ...overrides) }
}

/** How far (mm) the reference geometry may be from the frame numbers and the shock length. */
export const REFERENCE_TOLERANCE = 0.5

/**
 * The kinematic rules a library file must meet, as messages (empty when it
 * passes): the shock eyes are eyeToEye apart and the rear axle sits at
 * chainstay/bbDrop in the reference state (default chips), and for every chip
 * combination the linkage assembles over the full stroke with wheel travel
 * strictly increasing. Messages about a combination name it.
 */
export function checkSuspension(
  suspension: Suspension,
  frame: { chainstayLength: number; bbDrop: number },
): string[] {
  const problems: string[] = []
  const { points, shock, rearAxle } = withChips(suspension, defaultChips(suspension))

  const eyeA = points[shock.bodyEye]
  const eyeB = points[shock.shaftEye]
  if (eyeA && eyeB) {
    const apart = Math.hypot(eyeA.x - eyeB.x, eyeA.y - eyeB.y)
    if (Math.abs(apart - shock.eyeToEye) > REFERENCE_TOLERANCE) {
      problems.push(
        `shock eyes are ${apart.toFixed(1)} mm apart at top-out, not eyeToEye ${shock.eyeToEye} ` +
          `(±${REFERENCE_TOLERANCE})`,
      )
    }
  }

  const axle = points[rearAxle]
  const { chainstayLength, bbDrop } = frame
  const expected = { x: -Math.sqrt(chainstayLength ** 2 - bbDrop ** 2), y: bbDrop }
  if (axle && Number.isFinite(expected.x)) {
    const off = Math.hypot(axle.x - expected.x, axle.y - expected.y)
    if (off > REFERENCE_TOLERANCE) {
      problems.push(
        `rear axle "${rearAxle}" is ${off.toFixed(1)} mm from ` +
          `(${expected.x.toFixed(1)}, ${expected.y.toFixed(1)}), where chainstayLength ` +
          `${chainstayLength} and bbDrop ${bbDrop} put it (±${REFERENCE_TOLERANCE})`,
      )
    }
  }

  for (const combination of chipCombinations(suspension)) {
    const named = (problem: string) =>
      suspension.chips?.length
        ? `chips "${chipCombinationLabel(suspension, combination)}": ${problem}`
        : problem
    const result = sweepSuspension(withChips(suspension, combination))
    if (!result.ok) {
      // Mobility and references don't depend on the chips: report them once.
      if (result.error.kind === 'mobility' || result.error.kind === 'reference') {
        problems.push(result.error.message)
        break
      }
      problems.push(named(result.error.message))
      continue
    }
    const { samples } = result.sweep
    const stall = samples.findIndex((s, i) => i > 0 && s.wheelTravel <= samples[i - 1]!.wheelTravel)
    if (stall !== -1) {
      problems.push(named(`wheel travel stops increasing at stroke ${fmt(samples[stall]!.stroke)}`))
    }
  }
  return problems
}

/**
 * Solves the linkage exactly at `stroke` (clamped to the shock's stroke),
 * warm-started from the nearest sample of `sweep` (a sweep of the same suspension).
 */
export function poseAtStroke(suspension: Suspension, sweep: Sweep, stroke: number): PoseResult {
  const prepared = prepare(suspension)
  if (!prepared.ok) return prepared
  const { model } = prepared
  const first = sweep.samples[0]
  if (!first) return { ok: false, error: assemblyError(0, 'linkage') }

  const s = Math.min(Math.max(stroke, 0), suspension.shock.stroke)
  const nearest = sweep.samples.reduce((best, sample) =>
    Math.abs(sample.stroke - s) < Math.abs(best.stroke - s) ? sample : best,
  )
  const result = newton(model, unknownsOf(model, nearest), suspension.shock.eyeToEye - s)
  if (!result.ok) return { ok: false, error: assemblyError(s, result.culprit) }
  return { ok: true, pose: poseOf(model, result.q, s, first.rearAxle.y - first.wheelTravel) }
}
