/**
 * The Trace mode's editing session: a tracing project changed one user action
 * at a time, and what the fit makes of it. Pure; the UI only dispatches and
 * renders.
 */

import type { Geometry, Point } from '../geometry/solve'
import type { BikeFile, Provenance, Suspension } from '../library/bikeSchema'
import { DEFAULT_DRIVETRAIN, IDENTITY } from './convert'
import {
  calibrateProject,
  DEFAULT_CLICK_UNCERTAINTY,
  fitProject,
  type CalibrationResult,
  type PointFitResult,
  type Similarity,
} from './fit'
import {
  TRACE_SCHEMA_URL,
  TRACE_VERSION,
  type CalibrationLandmark,
  type Dimension,
  type DistanceConstraint,
  type PhotoMeta,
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

export type TraceAction =
  | { type: 'setPhoto'; photo: PhotoMeta }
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

/** Provenance given to a point when it's first clicked. */
const CLICKED: Provenance = { source: 'photo', uncertainty: DEFAULT_CLICK_UNCERTAINTY }

export function traceReducer(project: TraceProject, action: TraceAction): TraceProject {
  switch (action.type) {
    case 'setPhoto':
      return { ...project, photo: action.photo }
    case 'setPhotoUrl':
      return project.photo ? { ...project, photo: { ...project.photo, url: action.url } } : project
    case 'placeLandmark':
      return {
        ...project,
        calibration: {
          ...project.calibration,
          landmarks: { ...project.calibration.landmarks, [action.landmark]: action.at },
        },
      }
    case 'removeLandmark': {
      const landmarks = without(project.calibration.landmarks, action.landmark)
      return { ...project, calibration: { ...project.calibration, landmarks } }
    }
    case 'setDimension': {
      const dimensions = without(project.calibration.dimensions, action.dimension)
      if (action.length !== null) dimensions[action.dimension] = action.length
      return { ...project, calibration: { ...project.calibration, dimensions } }
    }
    case 'placePoint':
      return {
        ...project,
        points: { ...project.points, [action.point]: action.at },
        provenance: { [action.point]: CLICKED, ...project.provenance },
      }
    case 'removePoint': {
      const points = without(project.points, action.point)
      const typed = without(project.typed, action.point)
      const provenance = without(project.provenance, action.point)
      const constraints = project.constraints.filter(
        (c) => c.a !== action.point && c.b !== action.point,
      )
      return { ...project, points, typed, provenance, constraints }
    }
    case 'setTyped': {
      const typed = without(project.typed, action.point)
      if (action.at) typed[action.point] = action.at
      // A typed value is no longer a photo estimate; clearing it makes the click one again.
      const was = project.provenance[action.point]
      const source: Provenance['source'] | null = action.at
        ? 'typed'
        : Object.hasOwn(project.points, action.point)
          ? 'photo'
          : null
      const provenance =
        source && (was?.source === 'photo' || was?.source === 'typed')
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
  }
}

function without<T extends object>(record: T, key: keyof T): T {
  const copy = { ...record }
  delete copy[key]
  return copy
}

export interface TraceResults {
  /** Null until there is a photo to calibrate. */
  calibration: CalibrationResult | null
  /** Pixels to mm; null until calibrated. */
  transform: Similarity | null
  /** Null when there are clicks but no calibration to map them. */
  fit: PointFitResult | null
}

/** Calibrates the photo and fits the points, as far as the project allows. */
export function traceResults(project: TraceProject): TraceResults {
  const calibration = project.photo ? calibrateProject(project) : null
  const transform = calibration?.ok ? calibration.fit.transform : null
  const hasClicks = Object.keys(project.points).length > 0
  const fit = transform || !hasClicks ? fitProject(project, transform ?? IDENTITY) : null
  return { calibration, transform, fit }
}

/** Every named point, clicked or typed, in the order first added. */
export function pointNames(project: TraceProject): string[] {
  return [...new Set([...Object.keys(project.points), ...Object.keys(project.typed)])]
}
