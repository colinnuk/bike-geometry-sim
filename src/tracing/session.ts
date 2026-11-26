/**
 * The Trace mode's editing session: a tracing project changed one user action
 * at a time, and what the fit makes of it. Pure; the UI only dispatches and
 * renders.
 */

import type { Geometry, Point } from '../geometry/solve'
import { FRAME_BODY, type BikeFile, type Provenance, type Suspension } from '../library/bikeSchema'
import {
  checkSuspension,
  defaultChips,
  sweepSuspension,
  withChips,
  type KinematicsError,
  type Sweep,
} from '../suspension/kinematics'
import { DEFAULT_DRIVETRAIN, IDENTITY } from './convert'
import {
  calibrateProject,
  DEFAULT_CLICK_UNCERTAINTY,
  fitProject,
  toMm,
  toPx,
  type CalibrationResult,
  type PointFitResult,
  type Similarity,
} from './fit'
import { requiredPoints } from './ghosts'
import { linkedLandmark, linkedPoint, seedLinkedPoints, withPoint } from './linked'
import {
  TRACE_SCHEMA_URL,
  TRACE_VERSION,
  type CalibrationLandmark,
  type Dimension,
  type DistanceConstraint,
  type PhotoMeta,
  type Topology,
  type TraceProject,
} from './traceSchema'

/**
 * A fresh project for tracing the given bike configuration: its geometry
 * (as edited) for calibration targets, and no photo, clicks or topology yet.
 */
export function newProject(
  bike: BikeFile,
  configurationId: string,
  geometry: Geometry,
  drivetrain: Suspension['drivetrain'] = DEFAULT_DRIVETRAIN,
): TraceProject {
  const config = bike.configurations.find((c) => c.id === configurationId)
  return {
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
    configuration: { id: configurationId, label: config?.label ?? configurationId },
    photo: null,
    calibration: { landmarks: {}, dimensions: {} },
    points: {},
    typed: {},
    provenance: {},
    constraints: [],
    outlines: [],
    geometry: {
      frame: geometry.frame,
      fork: geometry.fork,
      wheels: geometry.wheels,
      ...(config?.published && { published: config.published }),
      drivetrain,
    },
  }
}

/**
 * Whether replacing the trace would lose work: anything placed, typed, drawn or
 * picked beyond what `newProject` starts with. Edited geometry or dimensions alone aren't.
 */
export function hasWork(project: TraceProject): boolean {
  return (
    project.photo !== null ||
    project.topology !== undefined ||
    Object.keys(project.calibration.landmarks).length > 0 ||
    Object.keys(project.points).length > 0 ||
    Object.keys(project.typed).length > 0 ||
    project.constraints.length > 0 ||
    project.outlines.length > 0
  )
}

/** The photographed bike, when it isn't the one traced. */
export type Photographed = NonNullable<TraceProject['calibration']['geometry']>

export type TraceAction =
  /**
   * The first photo on a trace turns its clicks into typed mm points and drops its
   * outlines, which aren't in this photo's pixels; `pendingOutlines` keeps them for `placeOutlines`.
   */
  | { type: 'setPhoto'; photo: PhotoMeta }
  /** Outlines in photo pixels, added to the trace (those whose body has gone are skipped). */
  | { type: 'placeOutlines'; outlines: TraceProject['outlines'] }
  | { type: 'setPhotoUrl'; url: string | null }
  | { type: 'placeLandmark'; landmark: CalibrationLandmark; at: Point }
  | { type: 'removeLandmark'; landmark: CalibrationLandmark }
  | { type: 'setDimension'; dimension: Dimension; length: number | null }
  | { type: 'placePoint'; point: string; at: Point }
  | { type: 'removePoint'; point: string }
  | { type: 'setTyped'; point: string; at: Point | null }
  | { type: 'setProvenance'; point: string; provenance: Provenance }
  | { type: 'addConstraint'; constraint: DistanceConstraint }
  | { type: 'removeConstraint'; index: number }
  /** A whole project: imported, opened from the library, or started on a template. */
  | { type: 'replace'; project: TraceProject }
  | { type: 'setTopology'; topology: Topology }
  | { type: 'setGeometry'; geometry: TraceProject['geometry'] }
  /** The bike in the photo, when it isn't the one traced; null when it is. */
  | { type: 'setPhotographed'; geometry: Photographed | null }
  | { type: 'setBike'; bike: TraceProject['bike'] }
  | { type: 'setConfiguration'; configuration: TraceProject['configuration'] }
  /** Outlines are in photo pixels; `ring` 0 is an outline's path, 1 on its holes. */
  | { type: 'addOutline'; body: string; path: Point[] }
  | { type: 'removeOutline'; outline: number }
  | { type: 'addHole'; outline: number; ring: Point[] }
  | { type: 'removeHole'; outline: number; hole: number }
  | { type: 'moveOutlineVertex'; outline: number; ring: number; vertex: number; at: Point }
  | { type: 'insertOutlineVertex'; outline: number; ring: number; index: number; at: Point }
  | { type: 'removeOutlineVertex'; outline: number; ring: number; vertex: number }

export function traceReducer(project: TraceProject, action: TraceAction): TraceProject {
  switch (action.type) {
    case 'setPhoto': {
      if (project.photo) return { ...project, photo: action.photo }
      // Without a photo, clicks and outlines are mm (y down), not this photo's pixels.
      // The clicks become typed mm points; the outlines go (see `pendingOutlines`).
      const typed = { ...project.typed }
      const provenance = { ...project.provenance }
      for (const [name, at] of Object.entries(project.points)) {
        typed[name] ??= toMm(IDENTITY, at)
        if (provenance[name]?.source === 'photo' || !provenance[name]) {
          provenance[name] = {
            source: 'estimated',
            uncertainty: provenance[name]?.uncertainty ?? DEFAULT_CLICK_UNCERTAINTY,
          }
        }
      }
      return { ...project, photo: action.photo, points: {}, typed, provenance, outlines: [] }
    }
    case 'placeOutlines': {
      const bodies = new Set(project.topology?.bodies.map((b) => b.id))
      const outlines = action.outlines.filter((o) => bodies.has(o.body))
      return { ...project, outlines: [...project.outlines, ...outlines] }
    }
    case 'setPhotoUrl':
      return project.photo ? { ...project, photo: { ...project.photo, url: action.url } } : project
    case 'placeLandmark': {
      const placed = {
        ...project,
        calibration: {
          ...project.calibration,
          landmarks: { ...project.calibration.landmarks, [action.landmark]: action.at },
        },
      }
      // The linkage point it also is moves with it.
      const point = linkedPoint(project, action.landmark)
      return point ? withPoint(placed, point, action.at) : placed
    }
    case 'removeLandmark': {
      const landmarks = without(project.calibration.landmarks, action.landmark)
      const removed = { ...project, calibration: { ...project.calibration, landmarks } }
      const point = linkedPoint(project, action.landmark)
      if (!point) return removed
      // Its point goes back to a ghost, but a typed position stays.
      const provenance = Object.hasOwn(project.typed, point)
        ? project.provenance
        : without(project.provenance, point)
      return { ...removed, points: without(project.points, point), provenance }
    }
    case 'setDimension': {
      const dimensions = without(project.calibration.dimensions, action.dimension)
      if (action.length !== null) dimensions[action.dimension] = action.length
      return { ...project, calibration: { ...project.calibration, dimensions } }
    }
    case 'placePoint': {
      const landmark = linkedLandmark(project, action.point)
      // Placing a landmark's point places the landmark, and so the point too.
      return landmark
        ? traceReducer(project, { type: 'placeLandmark', landmark, at: action.at })
        : withPoint(project, action.point, action.at)
    }
    case 'removePoint': {
      const landmark = linkedLandmark(project, action.point)
      // A shared spot comes off the photo once; a typed position goes too.
      const base =
        landmark && Object.hasOwn(project.calibration.landmarks, landmark)
          ? traceReducer(project, { type: 'removeLandmark', landmark })
          : project
      const points = without(base.points, action.point)
      const typed = without(base.typed, action.point)
      const provenance = without(base.provenance, action.point)
      const constraints = base.constraints.filter(
        (c) => c.a !== action.point && c.b !== action.point,
      )
      // A point the linkage can't do without stays in its bodies, to be placed again.
      const topology =
        base.topology && !requiredPoints(base.topology).includes(action.point)
          ? {
              ...base.topology,
              bodies: base.topology.bodies.map((b) => ({
                ...b,
                points: b.points.filter((p) => p !== action.point),
              })),
            }
          : base.topology
      return { ...base, points, typed, provenance, constraints, topology }
    }
    case 'setTyped': {
      // A point that was never clicked has nothing to fall back on; Remove deletes it instead.
      if (!action.at && !Object.hasOwn(project.points, action.point)) return project
      const typed = without(project.typed, action.point)
      if (action.at) typed[action.point] = action.at
      // A typed value is no longer a photo estimate; clearing it makes the click one again.
      const was = project.provenance[action.point]
      const source: Provenance['source'] = action.at ? 'typed' : 'photo'
      const provenance =
        was?.source === 'photo' || was?.source === 'typed'
          ? { ...project.provenance, [action.point]: { ...was, source } }
          : project.provenance
      return { ...project, typed, provenance }
    }
    case 'setProvenance':
      return {
        ...project,
        provenance: { ...project.provenance, [action.point]: action.provenance },
      }
    case 'addConstraint':
      return { ...project, constraints: [...project.constraints, action.constraint] }
    case 'removeConstraint':
      return { ...project, constraints: project.constraints.filter((_, i) => i !== action.index) }
    case 'replace':
      // A trace saved before landmarks were shared still has them to place once.
      return seedLinkedPoints(action.project)
    case 'setTopology': {
      // An outline can't outlive its body.
      const bodies = new Set(action.topology.bodies.map((b) => b.id))
      const outlines = project.outlines.filter((o) => bodies.has(o.body))
      return seedLinkedPoints({ ...project, topology: action.topology, outlines })
    }
    case 'setGeometry':
      return { ...project, geometry: action.geometry }
    case 'setPhotographed': {
      const calibration = without(project.calibration, 'geometry')
      if (action.geometry) calibration.geometry = action.geometry
      return { ...project, calibration }
    }
    case 'setBike':
      return { ...project, bike: action.bike }
    case 'setConfiguration':
      return { ...project, configuration: action.configuration }
    case 'addOutline':
      return {
        ...project,
        outlines: [...project.outlines, { body: action.body, path: action.path }],
      }
    case 'removeOutline':
      return { ...project, outlines: project.outlines.filter((_, i) => i !== action.outline) }
    case 'addHole':
      return withOutline(project, action.outline, (o) => ({
        ...o,
        holes: [...(o.holes ?? []), action.ring],
      }))
    case 'removeHole':
      return withOutline(project, action.outline, ({ holes = [], ...o }) => {
        const kept = holes.filter((_, i) => i !== action.hole)
        return kept.length > 0 ? { ...o, holes: kept } : o
      })
    case 'moveOutlineVertex':
      return withRing(project, action.outline, action.ring, (ring) =>
        // A pinned vertex keeps its anchor pair.
        ring.map((p, i) => (i === action.vertex ? { ...p, ...action.at } : p)),
      )
    case 'insertOutlineVertex':
      return withRing(project, action.outline, action.ring, (ring) => [
        ...ring.slice(0, action.index),
        action.at,
        ...ring.slice(action.index),
      ])
    case 'removeOutlineVertex':
      return withRing(project, action.outline, action.ring, (ring) =>
        ring.length > MIN_RING ? ring.filter((_, i) => i !== action.vertex) : ring,
      )
  }
}

/** The fewest vertices an outline ring may have. */
export const MIN_RING = 3

type PxOutline = TraceProject['outlines'][number]

function withOutline(
  project: TraceProject,
  index: number,
  change: (outline: PxOutline) => PxOutline,
): TraceProject {
  if (!project.outlines[index]) return project
  return { ...project, outlines: project.outlines.map((o, i) => (i === index ? change(o) : o)) }
}

/** Changes ring `ring` of an outline: 0 its path, 1 on its holes. */
function withRing(
  project: TraceProject,
  outline: number,
  ring: number,
  change: (ring: OutlineVertex[]) => OutlineVertex[],
): TraceProject {
  return withOutline(project, outline, (o) => {
    if (ring === 0) return { ...o, path: change(o.path) }
    const holes = o.holes ?? []
    if (!holes[ring - 1]) return o
    return { ...o, holes: holes.map((h, i) => (i === ring - 1 ? change(h) : h)) }
  })
}

function without<T extends object>(record: T, key: keyof T): T {
  const copy = { ...record }
  delete copy[key]
  return copy
}

export interface TraceResults {
  /** Null until there is a photo to calibrate. */
  calibration: CalibrationResult | null
  /** Pixels to mm: the identity without a photo (as on export); null until a photo is calibrated. */
  transform: Similarity | null
  /** Null when there are clicks but no calibration to map them. */
  fit: PointFitResult | null
}

/** Calibrates the photo and fits the points, as far as the project allows. */
export function traceResults(project: TraceProject): TraceResults {
  const calibration = project.photo ? calibrateProject(project) : null
  const transform = !calibration ? IDENTITY : calibration.ok ? calibration.fit.transform : null
  // Typed points need no calibration (as on export), so they fit before the photo is calibrated.
  const fitWith = transform ?? (Object.keys(project.points).length === 0 ? IDENTITY : null)
  const fit = fitWith ? fitProject(project, fitWith) : null
  return { calibration, transform, fit }
}

/** Every named point, clicked or typed, in the order first added. */
export function pointNames(project: TraceProject): string[] {
  return [...new Set([...Object.keys(project.points), ...Object.keys(project.typed)])]
}

/** An outline vertex: its position, and the anchor pair it's pinned to, if any. */
export type OutlineVertex = PxOutline['path'][number]

/** An outline in bike mm (y up): one held while a newly loaded photo is calibrated. */
export interface MmOutline {
  body: string
  /** Each vertex in mm, keeping its pin. */
  rings: OutlineVertex[][]
}

/** The outlines `setPhoto` will drop from a trace with no photo, in mm; empty otherwise. */
export function pendingOutlines(project: TraceProject): MmOutline[] {
  if (project.photo) return []
  return project.outlines.map((o) => ({
    body: o.body,
    rings: [o.path, ...(o.holes ?? [])].map((ring) =>
      ring.map((p) => ({ ...p, ...toMm(IDENTITY, p) })),
    ),
  }))
}

/** Held outlines in the photo's pixels, for `placeOutlines` once it is calibrated. */
export function outlinesOnPhoto(
  outlines: readonly MmOutline[],
  transform: Similarity,
): TraceProject['outlines'] {
  return outlines.map(({ body, rings }) => {
    const [path = [], ...holes] = rings.map((ring) =>
      ring.map((p) => ({ ...p, ...toPx(transform, p) })),
    )
    return holes.length > 0 ? { body, path, holes } : { body, path }
  })
}

/** Grübler mobility of a planar linkage of revolute pivots, before the shock: 3·moving − 2·pivots. */
export interface Mobility {
  dof: number
  moving: number
  /** Each point shared by n bodies is n − 1 pivots. */
  pivots: number
}

export function mobility(topology: Topology): Mobility {
  const moving = topology.bodies.filter((b) => b.id !== FRAME_BODY).length
  const shared = new Map<string, number>()
  for (const body of topology.bodies) {
    for (const point of new Set(body.points)) shared.set(point, (shared.get(point) ?? 0) + 1)
  }
  const pivots = [...shared.values()].reduce((sum, n) => sum + n - 1, 0)
  return { dof: 3 * moving - 2 * pivots, moving, pivots }
}

export interface TraceLinkage {
  /** The traced linkage at the fitted points. */
  suspension: Suspension
  mobility: Mobility
  /** The default-chip sweep, or why it fails. */
  sweep: { ok: true; sweep: Sweep } | { ok: false; error: KinematicsError }
  /** Every library rule the linkage breaks against the project's frame numbers. */
  problems: string[]
}

/**
 * The project's linkage at the fitted points, swept for a live leverage curve
 * and checked against the library's rules. Null until a topology is picked.
 */
export function traceLinkage(
  project: TraceProject,
  points: Readonly<Record<string, Point>>,
): TraceLinkage | null {
  const { topology } = project
  if (!topology) return null
  const suspension: Suspension = {
    ...Object.fromEntries(Object.entries(topology).filter(([, v]) => v !== undefined)),
    bodies: topology.bodies,
    shock: topology.shock,
    rearAxle: topology.rearAxle,
    caliperBody: topology.caliperBody,
    points: { ...points },
    drivetrain: project.geometry.drivetrain,
  }
  return {
    suspension,
    mobility: mobility(topology),
    sweep: sweepSuspension(withChips(suspension, defaultChips(suspension))),
    problems: checkSuspension(suspension, project.geometry.frame),
  }
}
