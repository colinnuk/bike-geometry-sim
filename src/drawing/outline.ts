/**
 * Body silhouettes: anchored outlines resolved to polygons in mm, and back.
 *
 * Each vertex is `{ a, b, u, v }`: in the frame where the anchor vector a→b is
 * the unit x-axis and its anticlockwise perpendicular the y-axis, so
 *
 *   P = A + u·(B − A) + v·perp(B − A),  perp(x, y) = (−y, x).
 *
 * The map from (u, v) to P is a similarity transform of the anchors, so an
 * outline follows its body's rigid motion exactly, and a frame outline
 * anchored to landmarks stretches when they move apart.
 */

import type { Point } from '../geometry/solve'
import {
  FRAME_BODY,
  FRAME_LANDMARKS,
  type FrameLandmark,
  type Outline,
  type Suspension,
  type Vertex,
} from '../library/bikeSchema'

export type Landmarks = Record<FrameLandmark, Point>

/** Where `name` sits: a body point first, then (for the frame) a landmark. */
function anchor(
  outline: Pick<Outline, 'body'>,
  name: string,
  points: Readonly<Record<string, Point>>,
  landmarks: Partial<Landmarks>,
): Point {
  const point =
    points[name] ??
    (outline.body === FRAME_BODY && (FRAME_LANDMARKS as readonly string[]).includes(name)
      ? landmarks[name as FrameLandmark]
      : undefined)
  if (!point) throw new Error(`Outline on "${outline.body}": no anchor "${name}"`)
  return point
}

/**
 * The outline as polygons in the coordinates of `points` and `landmarks` (mm):
 * element 0 is the path, the rest its holes.
 */
export function resolveOutline(
  outline: Outline,
  points: Readonly<Record<string, Point>>,
  landmarks: Partial<Landmarks>,
): Point[][] {
  const resolve = ({ a, b, u, v }: Vertex): Point => {
    const A = anchor(outline, a, points, landmarks)
    const B = anchor(outline, b, points, landmarks)
    const dx = B.x - A.x
    const dy = B.y - A.y
    return { x: A.x + u * dx - v * dy, y: A.y + u * dy + v * dx }
  }
  return [outline.path, ...(outline.holes ?? [])].map((ring) => ring.map(resolve))
}

/** The names a body's outline may anchor to: its points, plus the landmarks for the frame. */
export function outlineAnchors(suspension: Suspension, body: string): string[] {
  const own = suspension.bodies.find((b) => b.id === body)?.points ?? []
  return body === FRAME_BODY ? [...own, ...FRAME_LANDMARKS.filter((l) => !own.includes(l))] : own
}

/** Anchors closer together than this (mm) can't define a frame. */
const MIN_ANCHOR_SPAN = 1

/**
 * Anchors an absolute polygon (mm) to `anchors` (name → position, in the same
 * coordinates). Each vertex uses its entry in `pairs` when given, otherwise
 * its nearest anchor and the next nearest at least 1 mm away from that one.
 * The inverse of `resolveOutline` for one ring.
 */
export function anchorPolygon(
  polygon: readonly Point[],
  anchors: Readonly<Record<string, Point>>,
  pairs: readonly ([string, string] | undefined)[] = [],
): Vertex[] {
  const names = Object.keys(anchors)
  return polygon.map((P, i) => {
    const [a, b] = pairs[i] ?? nearestPair(P, anchors, names)
    const A = anchors[a]
    const B = anchors[b]
    if (!A || !B) throw new Error(`Unknown anchor "${A ? b : a}"`)
    const dx = B.x - A.x
    const dy = B.y - A.y
    const span2 = dx * dx + dy * dy
    if (a === b || span2 === 0) throw new Error(`Anchors "${a}" and "${b}" coincide`)
    const px = P.x - A.x
    const py = P.y - A.y
    return { a, b, u: (px * dx + py * dy) / span2, v: (py * dx - px * dy) / span2 }
  })
}

function nearestPair(
  P: Point,
  anchors: Readonly<Record<string, Point>>,
  names: readonly string[],
): [string, string] {
  const distance = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y)
  const byDistance = [...names].sort((m, n) => distance(P, anchors[m]!) - distance(P, anchors[n]!))
  const [a] = byDistance
  const b = a && byDistance.find((n) => distance(anchors[n]!, anchors[a]!) >= MIN_ANCHOR_SPAN)
  if (!a || !b) throw new Error('Needs two anchors at least 1 mm apart')
  return [a, b]
}

/**
 * Anchors absolute polygons (mm; element 0 the path, the rest holes) as an
 * outline on `body`, choosing anchor pairs as `anchorPolygon` does.
 */
export function anchorOutline(
  body: string,
  polygons: readonly (readonly Point[])[],
  anchors: Readonly<Record<string, Point>>,
): Outline {
  const [path = [], ...holes] = polygons.map((ring) => anchorPolygon(ring, anchors))
  return holes.length > 0 ? { body, path, holes } : { body, path }
}
