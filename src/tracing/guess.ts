/**
 * Starting outlines for a trace's bodies, guessed from its fitted points, for
 * the user to drag onto the photo. Pure; no DOM.
 *
 * Each link is the convex hull of its points, padded by a fixed margin. The
 * rings are built in mm and placed on the photo through its calibration (or
 * in mm, y down, without a photo), so they are ordinary pixel outlines.
 */

import type { Point } from '../geometry/solve'
import { FRAME_BODY } from '../library/bikeSchema'
import { projectTransform } from './convert'
import { fitProject, toPx } from './fit'
import type { TraceProject } from './traceSchema'

/** How far (mm) a link's outline stands off its pivots. */
const LINK_PADDING = 20

/** Vertices on a link's ring: one per direction, evenly spaced around it. */
const LINK_VERTICES = 20

export type GuessResult =
  { ok: true; outlines: TraceProject['outlines'] } | { ok: false; reason: string }

/** Outlines, in photo pixels, for every link in the project's topology that has none yet. */
export function guessOutlines(project: TraceProject): GuessResult {
  const { topology } = project
  if (!topology) return { ok: false, reason: 'Pick a topology first.' }

  const outlined = new Set(project.outlines.map((o) => o.body))
  const bodies = topology.bodies.filter((b) => b.id !== FRAME_BODY && !outlined.has(b.id))
  if (bodies.length === 0) return { ok: false, reason: 'Every link already has an outline.' }

  const mapped = projectTransform(project)
  if (!mapped.ok) return { ok: false, reason: `Calibrate the photo first: ${mapped.error}` }
  const fitted = fitProject(project, mapped.transform)
  if (!fitted.ok) return { ok: false, reason: `Fix the point fit first: ${fitted.error}` }
  const { points } = fitted.fit

  const outlines: TraceProject['outlines'] = []
  for (const body of bodies) {
    const at = body.points.flatMap((name) => points[name] ?? [])
    if (at.length === 0) continue
    const ring = paddedHull(at, LINK_PADDING, LINK_VERTICES)
    outlines.push({ body: body.id, path: ring.map((p) => toPx(mapped.transform, p)) })
  }
  return { ok: true, outlines }
}

/**
 * The points' convex hull grown by `padding`, sampled at `n` evenly spaced
 * outward directions: in each, the farthest point plus `padding` that way.
 * Anticlockwise in mm.
 */
function paddedHull(points: readonly Point[], padding: number, n: number): Point[] {
  return Array.from({ length: n }, (_, i) => {
    const angle = (2 * Math.PI * i) / n
    const d = { x: Math.cos(angle), y: Math.sin(angle) }
    let best = points[0]!
    for (const p of points) {
      if (p.x * d.x + p.y * d.y > best.x * d.x + best.y * d.y) best = p
    }
    return { x: best.x + padding * d.x, y: best.y + padding * d.y }
  })
}
