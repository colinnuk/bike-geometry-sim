/**
 * Calibration landmarks that are also linkage points: the rear axle and the
 * shock eyes are one spot on the photo each, placed once. Placing, moving or
 * removing either one does the same to the other. Pure.
 */

import type { Point } from '../geometry/solve'
import type { Provenance } from '../library/bikeSchema'
import { DEFAULT_CLICK_UNCERTAINTY } from './fit'
import type { CalibrationLandmark, Topology, TraceProject } from './traceSchema'

/** Provenance given to a point when it's first clicked. */
export const CLICKED: Provenance = { source: 'photo', uncertainty: DEFAULT_CLICK_UNCERTAINTY }

/** Each landmark the linkage shares, with the linkage point it is. */
export function linkedPairs(topology: Topology | undefined): [CalibrationLandmark, string][] {
  if (!topology) return []
  return [
    ['rearAxle', topology.rearAxle],
    ['shockBodyEye', topology.shock.bodyEye],
    ['shockShaftEye', topology.shock.shaftEye],
  ]
}

export function linkedPoint(project: TraceProject, landmark: CalibrationLandmark): string | null {
  return linkedPairs(project.topology).find(([l]) => l === landmark)?.[1] ?? null
}

export function linkedLandmark(project: TraceProject, point: string): CalibrationLandmark | null {
  return linkedPairs(project.topology).find(([, p]) => p === point)?.[0] ?? null
}

/** Clicks `point` at `at`, keeping its provenance if it has one. */
export function withPoint(project: TraceProject, point: string, at: Point): TraceProject {
  return {
    ...project,
    points: { ...project.points, [point]: at },
    provenance: { [point]: CLICKED, ...project.provenance },
  }
}

/** Places each linked point not yet clicked or typed where its landmark is. */
export function seedLinkedPoints(project: TraceProject): TraceProject {
  let seeded = project
  for (const [landmark, point] of linkedPairs(project.topology)) {
    const at = project.calibration.landmarks[landmark]
    const placed = Object.hasOwn(seeded.points, point) || Object.hasOwn(seeded.typed, point)
    if (at && !placed) seeded = withPoint(seeded, point, at)
  }
  return seeded
}
