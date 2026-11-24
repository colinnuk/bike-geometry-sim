/**
 * Tracing fit math: photo pixels to bike mm, then a weighted least-squares
 * adjustment of the traced points against known distances. Pure; no DOM.
 *
 * Pixels are y-down and mm y-up, so the calibration maps the mirrored pixel
 * (x, −y) through a proper similarity:
 *
 *   mm = scale · R(rotation) · (px.x, −px.y) + translation
 */

import { RIM_BSD, solve, type Geometry, type Point, type Wheel } from '../geometry/solve'
import {
  CALIBRATION_LANDMARKS,
  DIMENSION_ENDS,
  type CalibrationLandmark,
  type Dimension,
  type DistanceConstraint,
  type TraceProject,
} from './traceSchema'

export interface Similarity {
  /** mm per pixel. */
  scale: number
  /** Radians, anticlockwise, applied to the mirrored pixel. */
  rotation: number
  translation: Point
}

/** A clicked pixel whose position in mm is known. */
export interface Correspondence {
  name: string
  px: Point
  mm: Point
  /** Defaults to 1. */
  weight?: number
}

/** Two clicked pixels a known distance apart, in mm: a scale term only. */
export interface DistanceTerm {
  name: string
  a: Point
  b: Point
  length: number
  /** Defaults to 1. */
  weight?: number
}

export interface CalibrationFit {
  transform: Similarity
  /** Root mean square of the landmark residuals, mm. */
  rms: number
  /** Per landmark: the distance (mm) between where it maps and where it should be. */
  landmarks: { name: string; residual: number }[]
  /** Per dimension: mapped length minus known length, mm. */
  distances: { name: string; residual: number }[]
}

export type CalibrationResult = { ok: true; fit: CalibrationFit } | { ok: false; error: string }

export function toMm(t: Similarity, px: Point): Point {
  const c = Math.cos(t.rotation)
  const s = Math.sin(t.rotation)
  const x = px.x
  const y = -px.y
  return {
    x: t.scale * (c * x - s * y) + t.translation.x,
    y: t.scale * (s * x + c * y) + t.translation.y,
  }
}

export function toPx(t: Similarity, mm: Point): Point {
  const c = Math.cos(t.rotation)
  const s = Math.sin(t.rotation)
  const x = (mm.x - t.translation.x) / t.scale
  const y = (mm.y - t.translation.y) / t.scale
  return { x: c * x + s * y, y: -(-s * x + c * y) }
}

/**
 * Closed-form weighted least-squares similarity (Umeyama/Procrustes in 2D).
 * The rotation and the centroid-based translation are optimal for any scale,
 * and distance terms don't depend on either, so adding them leaves the cost
 * quadratic in scale alone:
 *
 *   scale = (Σ wᵢ yᵢ·R xᵢ + Σ wⱼ dⱼ Lⱼ) / (Σ wᵢ |xᵢ|² + Σ wⱼ dⱼ²)
 *
 * with xᵢ, yᵢ the centred pixels and mm, and dⱼ the pixel length of term j.
 */
export function calibrate(
  correspondences: readonly Correspondence[],
  distances: readonly DistanceTerm[] = [],
): CalibrationResult {
  if (correspondences.length < 2) {
    return {
      ok: false,
      error: `Calibration needs at least 2 landmarks with known positions to fix the rotation; got ${correspondences.length}.`,
    }
  }

  const mirrored = correspondences.map((c) => ({ x: c.px.x, y: -c.px.y }))
  const weights = correspondences.map((c) => c.weight ?? 1)
  const total = weights.reduce((sum, w) => sum + w, 0)
  if (!(total > 0)) return { ok: false, error: 'Calibration landmark weights must be positive.' }

  const mean = (pick: (i: number) => Point): Point => {
    let x = 0
    let y = 0
    weights.forEach((w, i) => {
      x += w * pick(i).x
      y += w * pick(i).y
    })
    return { x: x / total, y: y / total }
  }
  const muPx = mean((i) => mirrored[i]!)
  const muMm = mean((i) => correspondences[i]!.mm)

  let dot = 0
  let cross = 0
  let spread = 0
  weights.forEach((w, i) => {
    const x = { x: mirrored[i]!.x - muPx.x, y: mirrored[i]!.y - muPx.y }
    const y = { x: correspondences[i]!.mm.x - muMm.x, y: correspondences[i]!.mm.y - muMm.y }
    dot += w * (x.x * y.x + x.y * y.y)
    cross += w * (x.x * y.y - x.y * y.x)
    spread += w * (x.x * x.x + x.y * x.y)
  })
  if (spread < 1e-12) {
    return { ok: false, error: 'Calibration landmarks are all at the same pixel.' }
  }

  const rotation = Math.atan2(cross, dot)
  let numerator = Math.hypot(dot, cross)
  let denominator = spread
  for (const term of distances) {
    const w = term.weight ?? 1
    const d = Math.hypot(term.b.x - term.a.x, term.b.y - term.a.y)
    numerator += w * d * term.length
    denominator += w * d * d
  }
  const scale = numerator / denominator
  if (!(scale > 0)) return { ok: false, error: 'Calibration could not find a positive scale.' }

  const c = Math.cos(rotation)
  const s = Math.sin(rotation)
  const transform: Similarity = {
    scale,
    rotation,
    translation: {
      x: muMm.x - scale * (c * muPx.x - s * muPx.y),
      y: muMm.y - scale * (s * muPx.x + c * muPx.y),
    },
  }

  const landmarks = correspondences.map((corr) => {
    const at = toMm(transform, corr.px)
    return { name: corr.name, residual: Math.hypot(at.x - corr.mm.x, at.y - corr.mm.y) }
  })
  const rms = Math.sqrt(landmarks.reduce((sum, l) => sum + l.residual ** 2, 0) / landmarks.length)
  const lengths = distances.map((term) => ({
    name: term.name,
    residual: scale * Math.hypot(term.b.x - term.a.x, term.b.y - term.a.y) - term.length,
  }))
  return { ok: true, fit: { transform, rms, landmarks, distances: lengths } }
}

/** A point to adjust: its starting position and how far it may move (mm). */
export interface FitPoint {
  at: Point
  /** One standard deviation, mm. Zero (or `fixed`) holds the point exactly. */
  uncertainty: number
  fixed?: boolean
}

export interface ConstraintResidual extends DistanceConstraint {
  /** The fitted distance, mm. */
  distance: number
  /** `distance − length`, mm. */
  residual: number
}

export interface PointFit {
  points: Record<string, Point>
  constraints: ConstraintResidual[]
  iterations: number
  converged: boolean
}

export type PointFitResult = { ok: true; fit: PointFit } | { ok: false; error: string }

const MAX_ITERATIONS = 200

/**
 * Levenberg-Marquardt over the free points, minimising
 *
 *   Σ (displacement / uncertainty)² + Σ (constraint residual / tolerance)²
 *
 * Fixed points (typed, or zero uncertainty) never move.
 */
export function fitPoints(
  points: Readonly<Record<string, FitPoint>>,
  constraints: readonly DistanceConstraint[],
): PointFitResult {
  for (const c of constraints) {
    for (const end of [c.a, c.b]) {
      if (!Object.hasOwn(points, end)) {
        return { ok: false, error: `Constraint ${c.a}–${c.b}: unknown point "${end}".` }
      }
    }
  }

  const free = Object.keys(points).filter((n) => !points[n]!.fixed && points[n]!.uncertainty > 0)
  const index = new Map(free.map((n, i) => [n, 2 * i]))
  const n = 2 * free.length
  const x = free.flatMap((name) => [points[name]!.at.x, points[name]!.at.y])

  const at = (vars: number[], name: string): Point => {
    const i = index.get(name)
    return i === undefined ? points[name]!.at : { x: vars[i]!, y: vars[i + 1]! }
  }

  /** Residuals and their Jacobian rows (sparse: [column, value][]). */
  const evaluate = (vars: number[]) => {
    const r: number[] = []
    const rows: [number, number][][] = []
    free.forEach((name, k) => {
      const p = points[name]!
      r.push((vars[2 * k]! - p.at.x) / p.uncertainty, (vars[2 * k + 1]! - p.at.y) / p.uncertainty)
      rows.push([[2 * k, 1 / p.uncertainty]], [[2 * k + 1, 1 / p.uncertainty]])
    })
    for (const c of constraints) {
      const a = at(vars, c.a)
      const b = at(vars, c.b)
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      r.push((d - c.length) / c.tolerance)
      const row: [number, number][] = []
      if (d > 1e-12) {
        const ux = (a.x - b.x) / d / c.tolerance
        const uy = (a.y - b.y) / d / c.tolerance
        const ia = index.get(c.a)
        const ib = index.get(c.b)
        if (ia !== undefined) row.push([ia, ux], [ia + 1, uy])
        if (ib !== undefined) row.push([ib, -ux], [ib + 1, -uy])
      }
      rows.push(row)
    }
    return { r, rows }
  }
  const cost = (r: number[]) => r.reduce((sum, v) => sum + v * v, 0)

  let { r, rows } = evaluate(x)
  let current = cost(r)
  let lambda = 1e-3
  let iterations = 0
  let converged = n === 0

  while (!converged && iterations < MAX_ITERATIONS) {
    iterations++
    const jtj = Array.from({ length: n }, () => new Array<number>(n).fill(0))
    const jtr = new Array<number>(n).fill(0)
    rows.forEach((row, i) => {
      for (const [col, v] of row) {
        jtr[col]! += v * r[i]!
        for (const [col2, v2] of row) jtj[col]![col2]! += v * v2
      }
    })

    let improved = false
    while (lambda < 1e12) {
      const damped = jtj.map((row, i) => row.map((v, j) => (i === j ? v * (1 + lambda) : v)))
      const step = solveLinear(
        damped,
        jtr.map((v) => -v),
      )
      const trial = x.map((v, i) => v + step[i]!)
      const next = evaluate(trial)
      const nextCost = cost(next.r)
      if (nextCost < current) {
        const stepSize = Math.hypot(...step)
        x.splice(0, n, ...trial)
        ;({ r, rows } = next)
        converged = current - nextCost < 1e-14 * (1 + current) || stepSize < 1e-10
        current = nextCost
        lambda = Math.max(lambda / 10, 1e-12)
        improved = true
        break
      }
      lambda *= 10
    }
    if (!improved) converged = true
  }

  const fitted: Record<string, Point> = {}
  for (const name of Object.keys(points)) fitted[name] = at(x, name)
  const residuals = constraints.map((c) => {
    const a = fitted[c.a]!
    const b = fitted[c.b]!
    const distance = Math.hypot(a.x - b.x, a.y - b.y)
    return { ...c, distance, residual: distance - c.length }
  })
  return { ok: true, fit: { points: fitted, constraints: residuals, iterations, converged } }
}

/** Gaussian elimination with partial pivoting; `a` is square and positive definite here. */
function solveLinear(a: number[][], b: number[]): number[] {
  const n = b.length
  const m = a.map((row, i) => [...row, b[i]!])
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(m[row]![col]!) > Math.abs(m[pivot]![col]!)) pivot = row
    }
    ;[m[col], m[pivot]] = [m[pivot]!, m[col]!]
    const p = m[col]![col]!
    if (Math.abs(p) < 1e-300) continue
    for (let row = col + 1; row < n; row++) {
      const f = m[row]![col]! / p
      if (f === 0) continue
      for (let k = col; k <= n; k++) m[row]![k]! -= f * m[col]![k]!
    }
  }
  const out = new Array<number>(n).fill(0)
  for (let row = n - 1; row >= 0; row--) {
    let sum = m[row]![n]!
    for (let k = row + 1; k < n; k++) sum -= m[row]![k]! * out[k]!
    const p = m[row]![row]!
    out[row] = Math.abs(p) < 1e-300 ? 0 : sum / p
  }
  return out
}

/**
 * Where each calibration landmark sits in the bike's mm frame, from the
 * geometry. Shock eyes and tyre edges aren't known; they enter calibration
 * only through dimensions.
 */
export function landmarkTargets(
  geometry: Geometry,
): Partial<Record<CalibrationLandmark, Point>> | null {
  const solved = solve(geometry)
  if (!solved.ok) return null
  const { points, fromStance } = solved
  const nominal = (p: Point) => fromStance(p)
  const { chainstayLength, bbDrop } = geometry.frame
  return {
    bb: { x: 0, y: 0 },
    rearAxle: { x: -Math.sqrt(chainstayLength ** 2 - bbDrop ** 2), y: bbDrop },
    frontAxle: nominal(points.frontAxle),
    headTubeTop: nominal(points.headTubeTop),
    headTubeBottom: nominal(points.headTubeBottom),
  }
}

/**
 * Calibrates a project: clicked landmarks with geometry positions, plus known
 * dimensions. The positions come from the photographed bike's geometry when
 * the project gives one.
 */
export function calibrateProject(project: TraceProject): CalibrationResult {
  const targets = landmarkTargets(project.calibration.geometry ?? project.geometry)
  if (!targets) return { ok: false, error: 'The geometry could not be solved.' }
  const { landmarks, dimensions } = project.calibration
  const correspondences: Correspondence[] = []
  for (const name of CALIBRATION_LANDMARKS) {
    const px = landmarks[name]
    const mm = targets[name]
    if (px && mm) correspondences.push({ name, px, mm })
  }
  const distances: DistanceTerm[] = []
  for (const dimension of Object.keys(DIMENSION_ENDS) as Dimension[]) {
    const length =
      dimension === 'frontTyreDiameter' || dimension === 'rearTyreDiameter'
        ? tyreDiameter(project, TYRE_ENDS[dimension]).length
        : dimensions[dimension]
    const [from, to] = DIMENSION_ENDS[dimension]
    const a = landmarks[from]
    const b = landmarks[to]
    if (length !== undefined && a && b) distances.push({ name: dimension, a, b, length })
  }
  // The published wheelbase is the traced bike's, so it says nothing about a photo of another.
  const wheelbase = project.geometry.published?.wheelbase
  const { rearAxle, frontAxle } = landmarks
  if (wheelbase !== undefined && rearAxle && frontAxle && !project.calibration.geometry) {
    distances.push({ name: 'wheelbase', a: rearAxle, b: frontAxle, length: wheelbase })
  }
  return calibrate(correspondences, distances)
}

const TYRE_ENDS = { frontTyreDiameter: 'front', rearTyreDiameter: 'rear' } as const

/** A tyre's outer diameter (mm) estimated from its rim's bead seat and its width. */
export function tyreEstimate(wheel: Wheel): number {
  return RIM_BSD[wheel.rim] + 2 * wheel.tyreWidth
}

/**
 * A tyre's diameter as calibration uses it: the stored dimension, or while
 * there's none, the estimate from the wheel the photo shows.
 */
export function tyreDiameter(
  project: TraceProject,
  end: 'front' | 'rear',
): { length: number; estimated: boolean } {
  const stored = project.calibration.dimensions[`${end}TyreDiameter`]
  if (stored !== undefined) return { length: stored, estimated: false }
  const { wheels } = project.calibration.geometry ?? project.geometry
  return { length: tyreEstimate(wheels[end]), estimated: true }
}

/** Uncertainty (mm) of a clicked point with no provenance. */
export const DEFAULT_CLICK_UNCERTAINTY = 5

/**
 * Fits a project's points: clicks mapped to mm through `transform`, typed
 * points held fixed, each click weighted by its provenance uncertainty.
 */
export function fitProject(project: TraceProject, transform: Similarity): PointFitResult {
  const points: Record<string, FitPoint> = {}
  for (const [name, px] of Object.entries(project.points)) {
    points[name] = {
      at: toMm(transform, px),
      uncertainty: project.provenance[name]?.uncertainty ?? DEFAULT_CLICK_UNCERTAINTY,
    }
  }
  for (const [name, mm] of Object.entries(project.typed)) {
    points[name] = { at: mm, uncertainty: 0, fixed: true }
  }
  return fitPoints(points, project.constraints)
}
