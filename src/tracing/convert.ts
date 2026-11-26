/**
 * Tracing projects to bike files and back. Pure; no DOM.
 *
 * Export calibrates the photo, fits the points, anchors the pixel outlines to
 * their bodies, derives the rear-axle frame numbers and validates the result.
 * Import opens a bike file as a project of typed points with no photo.
 *
 * A project without a photo uses the identity calibration: its pixels are mm
 * with y flipped, so outlines and clicks still have somewhere to live.
 */

import { anchorPolygon, outlineAnchors, resolveOutline, type Landmarks } from '../drawing/outline'
import { solve, type Geometry, type Point } from '../geometry/solve'
import {
  FRAME_BODY,
  parseBikeFile,
  SCHEMA_URL,
  SCHEMA_VERSION,
  type BikeConfiguration,
  type BikeFile,
  type Suspension,
  type Vertex,
} from '../library/bikeSchema'
import {
  checkSuspension,
  defaultChips,
  REFERENCE_TOLERANCE,
  withChips,
} from '../suspension/kinematics'
import { airTravelLimit, defaultAirSpring } from '../suspension/springs'
import {
  calibrateProject,
  fitProject,
  landmarkTargets,
  toMm,
  toPx,
  type CalibrationFit,
  type ConstraintResidual,
  type Similarity,
} from './fit'
import { unplacedPoints } from './ghosts'
import { seedLinkedPoints } from './linked'
import type { TopologyTemplate } from './templates'
import {
  parseTraceProject,
  TRACE_SCHEMA_URL,
  TRACE_VERSION,
  type Topology,
  type TraceProject,
} from './traceSchema'

/** Pixels are mm, y down: the calibration of a project without a photo. */
export const IDENTITY: Similarity = { scale: 1, rotation: 0, translation: { x: 0, y: 0 } }

/** Drivetrain given to a project opened from a bike without a linkage. */
export const DEFAULT_DRIVETRAIN = {
  chainring: 32,
  cogs: [10, 12, 14, 16, 18, 21, 24, 28, 33, 39, 45, 52],
}

export type TransformResult =
  | { ok: true; transform: Similarity; calibration: CalibrationFit | null }
  | { ok: false; error: string }

/** How the project's pixels map to mm: its calibration, or the identity without a photo. */
export function projectTransform(project: TraceProject): TransformResult {
  if (!project.photo) return { ok: true, transform: IDENTITY, calibration: null }
  const result = calibrateProject(project)
  return result.ok
    ? { ok: true, transform: result.fit.transform, calibration: result.fit }
    : { ok: false, error: result.error }
}

/** The frame landmarks outlines anchor to, in the nominal frame (BB at the origin). */
export function nominalLandmarks(geometry: Geometry): Landmarks | null {
  const solved = solve(geometry)
  if (!solved.ok) return null
  const { points, fromStance } = solved
  return {
    bb: { x: 0, y: 0 },
    headTubeTop: fromStance(points.headTubeTop),
    headTubeBottom: fromStance(points.headTubeBottom),
    seatTubeTop: fromStance(points.seatTubeTop),
  }
}

export type ExportResult =
  | {
      ok: true
      bike: BikeFile
      /** Frame numbers changed to match the traced axle, and library rules the linkage breaks. */
      warnings: string[]
      /** Null without a photo. */
      calibration: CalibrationFit | null
      constraints: ConstraintResidual[]
    }
  | {
      ok: false
      errors: string[]
      warnings: string[]
      /** Template points still to place, in template order, when that's why it failed. */
      unplaced?: string[]
    }

/** Rounds away float noise, so an export re-imported and exported again is identical. */
const round = (value: number, places: number) => {
  const f = 10 ** places
  return Math.round(value * f) / f + 0
}
const roundPoint = (p: Point): Point => ({ x: round(p.x, 3), y: round(p.y, 3) })

/** Exports a project as a one-configuration bike file. */
export function exportBike(project: TraceProject): ExportResult {
  const parsed = parseTraceProject(project)
  if (!parsed.ok) return { ok: false, errors: parsed.errors, warnings: [] }
  const unplaced = unplacedPoints(project)
  if (unplaced.length > 0) {
    return {
      ok: false,
      errors: [`Place every template point first; still to place: ${unplaced.join(', ')}`],
      warnings: [],
      unplaced,
    }
  }
  const warnings: string[] = []
  const fail = (errors: string[]): ExportResult => ({ ok: false, errors, warnings })

  // 1. Calibrate, only when there are pixels to map.
  const hasPixels = Object.keys(project.points).length > 0 || project.outlines.length > 0
  const mapped = hasPixels
    ? projectTransform(project)
    : ({ ok: true, transform: IDENTITY, calibration: null } as const)
  if (!mapped.ok) return fail([`Calibration: ${mapped.error}`])
  const { transform, calibration } = mapped

  // 2. Fit the points.
  const fitted = fitProject(project, transform)
  if (!fitted.ok) return fail([`Point fit: ${fitted.error}`])
  const points = Object.fromEntries(
    Object.entries(fitted.fit.points).map(([name, p]) => [name, roundPoint(p)]),
  )

  const { frame, wheels, published, drivetrain } = project.geometry
  const fork = forkForTravel(project.geometry.fork, warnings)
  let configuration: BikeConfiguration = {
    id: project.configuration.id,
    label: project.configuration.label,
    frame: { ...frame },
    fork,
    wheels,
    ...(published && { published }),
  }

  if (project.topology) {
    const { topology } = project
    let suspension: Suspension = {
      points,
      ...stripUndefined(topology),
      drivetrain,
    }

    // 3. Outlines, anchored to their bodies (and the frame's landmarks). On a
    // photo of another bike, they're anchored where that bike's landmarks and
    // rear axle sit, so they stretch onto the traced one.
    if (project.outlines.length > 0) {
      const landmarks = nominalLandmarks(project.geometry)
      const photographed = project.calibration.geometry
      const shownLandmarks = photographed ? nominalLandmarks(photographed) : landmarks
      const shownAxle = photographed && landmarkTargets(photographed)?.rearAxle
      if (!landmarks || !shownLandmarks) {
        return fail(['Outlines: the geometry could not be solved'])
      }
      const shownPoints = shownAxle ? { ...points, [topology.rearAxle]: shownAxle } : points
      const outlines = []
      for (const outline of project.outlines) {
        const anchorsIn = (at: Record<string, Point>, marks: Landmarks) => {
          const anchors: Record<string, Point> = {}
          for (const name of outlineAnchors(suspension, outline.body)) {
            const p =
              at[name] ?? (outline.body === FRAME_BODY ? marks[name as keyof Landmarks] : undefined)
            if (p) anchors[name] = p
          }
          return anchors
        }
        const shown = anchorsIn(shownPoints, shownLandmarks)
        const traced = anchorsIn(points, landmarks)
        const rings = [outline.path, ...(outline.holes ?? [])]
        try {
          const anchored = rings.map((ring) =>
            anchorStably(
              ring.map((p) => toMm(transform, p)),
              shown,
              traced,
              ring.map((p) => p.anchors),
            ),
          )
          anchored.forEach(({ unsettled }, r) => {
            if (unsettled.length === 0) return
            warnings.push(
              `Outline on "${outline.body}": ${r === 0 ? 'path' : `hole ${r}`} vertices ` +
                `${unsettled.join(', ')} sit where their nearest anchors swap; move them a little, ` +
                `or a re-imported bike file will re-anchor them differently.`,
            )
          })
          const [path = [], ...holes] = anchored.map((a) => a.vertices)
          outlines.push(
            holes.length > 0 ? { body: outline.body, path, holes } : { body: outline.body, path },
          )
        } catch (e) {
          return fail([`Outline on "${outline.body}": ${(e as Error).message}`])
        }
      }
      suspension = { ...suspension, outlines }
    }

    // 4. Provenance.
    if (Object.keys(project.provenance).length > 0) {
      suspension = { ...suspension, provenance: project.provenance }
    }

    // 5. The frame's chainstay and BB drop must put the rear axle where it was traced.
    const axle = withChips(suspension, defaultChips(suspension)).points[topology.rearAxle]
    if (axle) {
      const expected = {
        x: -Math.sqrt(frame.chainstayLength ** 2 - frame.bbDrop ** 2),
        y: frame.bbDrop,
      }
      const off = Math.hypot(axle.x - expected.x, axle.y - expected.y)
      if (!(off <= REFERENCE_TOLERANCE)) {
        const derived = {
          chainstayLength: round(Math.hypot(axle.x, axle.y), 1),
          bbDrop: round(axle.y, 1),
        }
        const changes = (['chainstayLength', 'bbDrop'] as const)
          .filter((key) => derived[key] !== frame[key])
          .map((key) => `${key} ${frame[key]} → ${derived[key]}`)
        warnings.push(
          `Rear axle: traced ${Number.isFinite(off) ? `${off.toFixed(1)} mm` : 'away'} from where the ` +
            `geometry puts it; ${changes.join(' and ')} derived from the traced axle. Type the ` +
            `rear axle to keep the published numbers instead.`,
        )
        configuration = { ...configuration, frame: { ...frame, ...derived } }
      }
    }
    configuration = { ...configuration, suspension }
  }

  // 6. Validate.
  const bike = parseBikeFile({
    $schema: SCHEMA_URL,
    schemaVersion: SCHEMA_VERSION,
    ...project.bike,
    defaultConfiguration: configuration.id,
    configurations: [configuration],
  })
  if (!bike.ok) return fail(bike.errors)

  const solved = solve(configuration)
  if (!solved.ok) {
    warnings.push(`Geometry: ${solved.error.field}: ${solved.error.message}`)
  } else if (configuration.suspension) {
    for (const problem of checkSuspension(configuration.suspension, configuration.frame)) {
      warnings.push(`Suspension: ${problem}`)
    }
  }
  return { ok: true, bike: bike.bike, warnings, calibration, constraints: fitted.fit.constraints }
}

type Fork = TraceProject['geometry']['fork']

/**
 * The fork with a spring that suits its travel: an air spring the travel would
 * squeeze to nothing (its travel raised since, say) becomes the default for
 * that travel, as the bike view does; one on a rigid fork goes. Each is warned of.
 */
function forkForTravel(fork: Fork, warnings: string[]): Fork {
  const { spring, travel } = fork
  if (!spring) return fork
  if (travel === undefined) {
    warnings.push('Fork: a rigid fork has no spring, so the spring was left out.')
    const rigid = { ...fork }
    delete rigid.spring
    return rigid
  }
  if (spring.type !== 'air' || travel < airTravelLimit(spring)) return fork
  warnings.push(
    `Fork: the air spring's chamber is too small for ${travel} mm of travel with every ` +
      `spacer fitted, so the default chamber for that travel was used.`,
  )
  return { ...fork, spring: defaultAirSpring('fork', travel) }
}

/**
 * Anchors a ring traced among the `shown` anchors, choosing for each vertex
 * the pair nearest to where it lands among the `traced` ones. Re-anchoring the
 * resolved outline (as a re-imported bike file does) then picks the same pairs.
 * `u` and `v` are rounded to 6 decimals before the check, as they're written.
 * `unsettled` lists the vertices (by index) where no pair settles: the nearest
 * pair flips between two as the photographed bike stretches onto the traced one.
 * A vertex with a pair in `pinned` takes that pair as it is.
 */
function anchorStably(
  ring: readonly Point[],
  shown: Readonly<Record<string, Point>>,
  traced: Readonly<Record<string, Point>>,
  pinned: readonly ([string, string] | undefined)[] = [],
): { vertices: Vertex[]; unsettled: number[] } {
  const unsettled: number[] = []
  const vertices = ring.map((P, i) => {
    const anchor = (pair?: [string, string]) => {
      const [v] = anchorPolygon([P], shown, [pair])
      return { ...v!, u: round(v!.u, 6), v: round(v!.v, 6) }
    }
    const pin = pinned[i]
    if (pin) return anchor(pin)
    /** The pair nearest where `vertex` lands on the traced bike. */
    const settled = (vertex: Vertex): [string, string] => {
      const [[landed] = []] = resolveOutline({ body: '', path: [vertex] }, traced, {})
      const [nearest] = anchorPolygon([landed!], traced)
      return [nearest!.a, nearest!.b]
    }
    let vertex = anchor()
    for (let tries = 0; tries < 8; tries++) {
      const [a, b] = settled(vertex)
      if (vertex.a === a && vertex.b === b) return vertex
      vertex = anchor([a, b])
    }
    unsettled.push(i)
    return vertex
  })
  return { vertices, unsettled }
}

function stripUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T
}

export type ImportBikeResult = { ok: true; project: TraceProject } | { ok: false; errors: string[] }

/**
 * Opens one configuration of a bike file (by default its default) as a
 * project: every point typed, no photo, outlines resolved to mm.
 */
export function importBike(bike: BikeFile, configurationId?: string): ImportBikeResult {
  const id = configurationId ?? bike.defaultConfiguration
  const config = bike.configurations.find((c) => c.id === id)
  if (!config) return { ok: false, errors: [`No configuration with id "${id}"`] }
  const { frame, fork, wheels, published, suspension } = config

  let topology: Topology | undefined
  let outlines: TraceProject['outlines'] = []
  if (suspension) {
    const { bodies, shock, rearAxle, caliperBody, idler, jackshaft, chips } = suspension
    topology = stripUndefined({ bodies, shock, rearAxle, caliperBody, idler, jackshaft, chips })
    const anchored = suspension.outlines
    if (anchored?.length) {
      const landmarks = nominalLandmarks(config)
      if (!landmarks) return { ok: false, errors: ['Outlines: the geometry could not be solved'] }
      outlines = anchored.map((outline) => {
        const anchors: Record<string, Point> = {}
        for (const name of outlineAnchors(suspension, outline.body)) {
          const p =
            suspension.points[name] ??
            (outline.body === FRAME_BODY ? landmarks[name as keyof Landmarks] : undefined)
          if (p) anchors[name] = p
        }
        const vertices = [outline.path, ...(outline.holes ?? [])]
        // A vertex keeps its pair as a pin wherever export wouldn't choose that pair itself.
        const [path = [], ...holes] = resolveOutline(outline, suspension.points, landmarks).map(
          (ring, r) => {
            const chosen = anchorStably(ring, anchors, anchors).vertices
            return ring.map((p, i) => {
              const { a, b } = vertices[r]![i]!
              const pinned = chosen[i]!.a !== a || chosen[i]!.b !== b
              return {
                ...toPx(IDENTITY, p),
                ...(pinned && { anchors: [a, b] as [string, string] }),
              }
            })
          },
        )
        return holes.length > 0 ? { body: outline.body, path, holes } : { body: outline.body, path }
      })
    }
  }

  const project: TraceProject = {
    $schema: TRACE_SCHEMA_URL,
    traceVersion: TRACE_VERSION,
    bike: {
      brand: bike.brand,
      model: bike.model,
      year: bike.year,
      size: bike.size,
      category: bike.category,
      source: bike.source,
    },
    configuration: { id: config.id, label: config.label },
    photo: null,
    calibration: { landmarks: {}, dimensions: {} },
    points: {},
    typed: { ...suspension?.points },
    provenance: { ...suspension?.provenance },
    constraints: [],
    ...(topology && { topology }),
    outlines,
    geometry: {
      frame,
      fork,
      wheels,
      ...(published && { published }),
      drivetrain: suspension?.drivetrain ?? DEFAULT_DRIVETRAIN,
    },
  }
  const parsed = parseTraceProject(project)
  return parsed.ok ? { ok: true, project: parsed.project } : { ok: false, errors: parsed.errors }
}

export type ImportFileResult =
  { ok: true; kind: 'trace' | 'bike'; project: TraceProject } | { ok: false; errors: string[] }

/** The error for JSON that `fileKind` doesn't recognise. */
export const UNRECOGNISED_FILE =
  'Not a bike file (schemaVersion) or a tracing project (traceVersion)'

/**
 * What an opened JSON value claims to be: a tracing project by its trace
 * version field, a bike file by its schema version field, else null.
 */
export function fileKind(json: unknown): 'trace' | 'bike' | null {
  if (typeof json !== 'object' || json === null) return null
  if ('traceVersion' in json) return 'trace'
  if ('schemaVersion' in json) return 'bike'
  return null
}

/** Opens an imported JSON value: a tracing project as is, or a bike file's default configuration. */
export function importFile(json: unknown): ImportFileResult {
  switch (fileKind(json)) {
    case 'trace': {
      const parsed = parseTraceProject(json)
      return parsed.ok ? { ok: true, kind: 'trace', project: parsed.project } : parsed
    }
    case 'bike': {
      const parsed = parseBikeFile(json)
      if (!parsed.ok) return parsed
      const opened = importBike(parsed.bike)
      return opened.ok ? { ok: true, kind: 'bike', project: opened.project } : opened
    }
    case null:
      return { ok: false, errors: [UNRECOGNISED_FILE] }
  }
}

/**
 * Starts a project on a template: its id and its topology. Its points not yet
 * placed show as ghosts (see `ghostPoints`). The project's drivetrain is kept.
 * Over an existing linkage it starts the linkage again, so the old one's
 * points, typed values and constraints go too; a first pick keeps points
 * placed before it. The rear axle and shock eyes are placed from their
 * calibration landmarks, if those are.
 */
export function applyTemplate(project: TraceProject, template: TopologyTemplate): TraceProject {
  const bodies = new Set(template.topology.bodies.map((b) => b.id))
  const started = {
    ...project,
    templateId: template.id,
    topology: template.topology,
    outlines: project.outlines.filter((o) => bodies.has(o.body)),
  }
  if (!project.topology) return seedLinkedPoints(started)
  return seedLinkedPoints({ ...started, points: {}, typed: {}, provenance: {}, constraints: [] })
}
