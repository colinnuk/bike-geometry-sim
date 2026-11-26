/**
 * Ghost points: where a picked template expects each point that hasn't been
 * placed yet, aligned on the traced rear axle. Pure.
 */

import type { Point } from '../geometry/solve'
import { landmarkTargets, toMm, toPx, type Similarity } from './fit'
import { TEMPLATES, type TopologyTemplate } from './templates'
import type { Topology, TraceProject } from './traceSchema'

/** The template the project was started on, if it's one we know. */
export function projectTemplate(project: TraceProject): TopologyTemplate | null {
  return TEMPLATES.find((t) => t.id === project.templateId) ?? null
}

/**
 * The points the linkage can't do without: the shock eyes, rear axle, idler
 * and jackshaft. Removing one only clears where it was placed.
 */
export function requiredPoints(topology: Topology): string[] {
  return [
    topology.shock.bodyEye,
    topology.shock.shaftEye,
    topology.rearAxle,
    ...(topology.idler ? [topology.idler.point] : []),
    ...(topology.jackshaft ? [topology.jackshaft.point] : []),
  ]
}

/** Every point the linkage names. */
function linkagePoints(topology: Topology): Set<string> {
  return new Set([...topology.bodies.flatMap((b) => b.points), ...requiredPoints(topology)])
}

/** The template's points still in the linkage, in template order. */
export function templatePoints(project: TraceProject): string[] {
  const template = projectTemplate(project)
  if (!template || !project.topology) return []
  const inLinkage = linkagePoints(project.topology)
  return Object.keys(template.points).filter((name) => inLinkage.has(name))
}

/** The template's points still in the linkage that are neither clicked nor typed, in template order. */
export function unplacedPoints(project: TraceProject): string[] {
  return templatePoints(project).filter(
    (name) => !Object.hasOwn(project.points, name) && !Object.hasOwn(project.typed, name),
  )
}

export interface Ghost {
  /** Bike mm, y up. */
  mm: Point
  /** Photo pixels. */
  px: Point
}

/**
 * Each unplaced template point at the template's position, moved so the
 * template's rear axle lands on the traced one: the rear-axle landmark if it's
 * placed, otherwise where the geometry puts the axle. `transform` maps pixels
 * to mm; with none (an uncalibrated photo) there are no ghosts.
 */
export function ghostPoints(
  project: TraceProject,
  transform: Similarity | null,
): Record<string, Ghost> {
  const template = projectTemplate(project)
  if (!transform || !template) return {}
  const landmark = project.calibration.landmarks.rearAxle
  const traced = landmark
    ? toMm(transform, landmark)
    : landmarkTargets(project.calibration.geometry ?? project.geometry)?.rearAxle
  const own = template.points[template.topology.rearAxle]
  if (!traced || !own) return {}
  const shift = { x: traced.x - own.x, y: traced.y - own.y }
  return Object.fromEntries(
    unplacedPoints(project).map((name) => {
      const at = template.points[name]!
      const mm = { x: at.x + shift.x, y: at.y + shift.y }
      return [name, { mm, px: toPx(transform, mm) }]
    }),
  )
}
