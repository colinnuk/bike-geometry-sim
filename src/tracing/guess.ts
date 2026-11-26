/**
 * Starting outlines for a trace's bodies, guessed from its geometry and
 * fitted points, for the user to drag onto the photo. Pure; no DOM.
 *
 * Each link is the convex hull of its points, padded by a fixed margin. The
 * front frame is the union of its four tubes (offset centrelines between the
 * frame landmarks), a fill at each joint and a pad round each of its pivots
 * that the tubes don't already cover: one outer ring with the main triangle as
 * its hole. The rings are built in mm and placed on the photo through its
 * calibration (or in mm, y down, without a photo), so they are ordinary pixel
 * outlines.
 */

import type { Point } from '../geometry/solve'
import { FRAME_BODY } from '../library/bikeSchema'
import { nominalLandmarks, projectTransform } from './convert'
import { fitProject, toPx } from './fit'
import type { TraceProject } from './traceSchema'

/** How far (mm) a link's outline stands off its pivots. */
const LINK_PADDING = 20

/** Vertices on a link's ring: one per direction, evenly spaced around it. */
const LINK_VERTICES = 20

/** The frame's tubes: their ends (frame landmarks) and widths (mm). */
const TUBES = [
  { ends: ['headTubeTop', 'headTubeBottom'], width: 50 },
  { ends: ['headTubeTop', 'seatTubeTop'], width: 40 },
  { ends: ['headTubeBottom', 'bb'], width: 60 },
  { ends: ['bb', 'seatTubeTop'], width: 40 },
] as const

/** Radius (mm) of the pad round each frame pivot. */
const PIVOT_PADDING = 20

/** Vertices round the far end of a pivot's pad. */
const PAD_VERTICES = 5

type Pair = [string, string]
type Outline = TraceProject['outlines'][number]

export type GuessResult = { ok: true; outlines: Outline[] } | { ok: false; reason: string }

/** Outlines, in photo pixels, for every body in the project's topology that has none yet. */
export function guessOutlines(project: TraceProject): GuessResult {
  const { topology } = project
  if (!topology) return { ok: false, reason: 'Pick a topology first.' }

  const outlined = new Set(project.outlines.map((o) => o.body))
  const bodies = topology.bodies.filter((b) => !outlined.has(b.id))
  if (bodies.length === 0) return { ok: false, reason: 'Every body already has an outline.' }

  const mapped = projectTransform(project)
  if (!mapped.ok) return { ok: false, reason: `Calibrate the photo first: ${mapped.error}` }
  const fitted = fitProject(project, mapped.transform)
  if (!fitted.ok) return { ok: false, reason: `Fix the point fit first: ${fitted.error}` }
  const { points } = fitted.fit
  const px = (p: Point) => toPx(mapped.transform, p)

  const outlines: Outline[] = []
  for (const body of bodies) {
    const at = body.points.flatMap((name) => points[name] ?? [])
    if (body.id === FRAME_BODY) {
      // The landmarks of the bike in the photo, which the fitted points are among.
      const landmarks = nominalLandmarks(project.calibration.geometry ?? project.geometry)
      const frame = landmarks && frameRings(landmarks, at)
      if (!frame) continue
      const ring = (vertices: Tagged[]) =>
        vertices.map(({ p, anchors }) => ({ ...px(p), ...(anchors && { anchors }) }))
      outlines.push({ body: body.id, path: ring(frame.outer), holes: [ring(frame.hole)] })
      continue
    }
    if (at.length === 0) continue
    outlines.push({ body: body.id, path: paddedHull(at, LINK_PADDING, LINK_VERTICES).map(px) })
  }
  // The frame's shape can fail to close and a link can lack fitted points; those are skipped,
  // and when nothing is left the button would do nothing.
  if (outlines.length === 0)
    return { ok: false, reason: 'Couldn’t guess an outline for these bodies.' }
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

/** A vertex (mm) and the anchor pair it stretches with, if it lies on a tube edge. */
interface Tagged {
  p: Point
  anchors?: Pair
}

/** A convex piece of the frame, anticlockwise; `edges[i]` tags the edge from vertex i. */
interface Piece {
  vertices: Tagged[]
  edges: (Pair | undefined)[]
}

const add = (a: Point, b: Point, k = 1): Point => ({ x: a.x + k * b.x, y: a.y + k * b.y })
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const unit = (v: Point): Point => {
  const length = Math.hypot(v.x, v.y)
  return { x: v.x / length, y: v.y / length }
}
const perp = (v: Point): Point => ({ x: -v.y, y: v.x })

/**
 * The front frame in mm: an outer ring round the tubes and the pivot pads,
 * and the main triangle inside it. Null if the pieces don't make that shape.
 */
function frameRings(
  landmarks: Record<(typeof TUBES)[number]['ends'][number], Point>,
  pivots: readonly Point[],
): { outer: Tagged[]; hole: Tagged[] } | null {
  const tubes = TUBES.map(({ ends: [a, b], width }) => {
    const A = landmarks[a]
    const B = landmarks[b]
    const n = perp(unit(sub(B, A)))
    const h = width / 2
    const pair: Pair = [a, b]
    const corners = [add(A, n, -h), add(B, n, -h), add(B, n, h), add(A, n, h)]
    return {
      A,
      B,
      h,
      corners,
      piece: {
        vertices: corners.map((p) => ({ p, anchors: pair })),
        edges: [pair, undefined, pair, undefined],
      },
    }
  })

  // Fill each joint with the hull of its tubes' corners there.
  const joints = Object.values(landmarks).map((L): Piece => {
    const corners = tubes.flatMap((tube) =>
      tube.A === L
        ? [tube.piece.vertices[0]!, tube.piece.vertices[3]!]
        : tube.B === L
          ? [tube.piece.vertices[1]!, tube.piece.vertices[2]!]
          : [],
    )
    const vertices = convexHull(corners)
    return { vertices, edges: vertices.map(() => undefined) }
  })

  // A pad round each pivot the tubes don't cover, joined to its nearest tube.
  const pads = pivots.flatMap((P): Piece[] => {
    let best = { Q: P, distance: Infinity, h: 0, n: { x: 0, y: 1 } }
    for (const { A, B, h } of tubes) {
      const AB = sub(B, A)
      const t = Math.min(
        1,
        Math.max(0, ((P.x - A.x) * AB.x + (P.y - A.y) * AB.y) / (AB.x ** 2 + AB.y ** 2)),
      )
      const Q = add(A, AB, t)
      const distance = Math.hypot(P.x - Q.x, P.y - Q.y)
      if (distance < best.distance) best = { Q, distance, h, n: perp(unit(AB)) }
    }
    const { Q, distance, h } = best
    if (distance + PIVOT_PADDING <= h + 0.5) return []
    const d = distance < 1 ? best.n : unit(sub(P, Q))
    const n = perp(d)
    const r = PIVOT_PADDING
    const arc = Array.from({ length: PAD_VERTICES }, (_, i) => {
      const angle = -Math.PI / 2 + (Math.PI * i) / (PAD_VERTICES - 1)
      return add(add(P, d, r * Math.cos(angle)), n, r * Math.sin(angle))
    })
    const vertices = [add(Q, n, -r), ...arc, add(Q, n, r)].map((p) => ({ p }))
    return [{ vertices, edges: vertices.map(() => undefined) }]
  })

  const rings = union([...tubes.map((t) => t.piece), ...joints, ...pads]).map((ring) =>
    withHandles(simplify(ring)),
  )
  const areas = rings.map((ring) => area(ring.map((v) => v.p)))
  const outer = argmax(rings, (_, i) => areas[i]!)
  const hole = argmax(rings, (_, i) => -areas[i]!)
  if (!outer || !hole || areas[rings.indexOf(outer)]! <= 0 || areas[rings.indexOf(hole)]! >= 0) {
    return null
  }
  return { outer, hole }
}

function argmax<T>(items: readonly T[], score: (item: T, i: number) => number): T | undefined {
  let best: T | undefined
  let bestScore = -Infinity
  items.forEach((item, i) => {
    const s = score(item, i)
    if (s > bestScore) {
      best = item
      bestScore = s
    }
  })
  return best
}

/** The signed area of a ring, positive anticlockwise. */
function area(ring: readonly Point[]): number {
  let sum = 0
  ring.forEach((p, i) => (sum += cross(p, ring[(i + 1) % ring.length]!)))
  return sum / 2
}

/** The convex hull, anticlockwise (Andrew's monotone chain). */
function convexHull(points: readonly Tagged[]): Tagged[] {
  const sorted = [...points].sort((a, b) => a.p.x - b.p.x || a.p.y - b.p.y)
  const half = (list: Tagged[]) => {
    const out: Tagged[] = []
    for (const v of list) {
      while (
        out.length >= 2 &&
        cross(sub(out.at(-1)!.p, out.at(-2)!.p), sub(v.p, out.at(-2)!.p)) <= 0
      ) {
        out.pop()
      }
      out.push(v)
    }
    out.pop()
    return out
  }
  return [...half(sorted), ...half([...sorted].reverse())]
}

/** Lengths (mm) below this count as zero. */
const EPS = 1e-6

/**
 * The boundary of a union of convex pieces, as rings: anticlockwise round
 * the outside, clockwise round holes. Each edge is split where others cross
 * or touch it; the parts inside another piece are dropped, as are parts
 * shared with another piece (keeping one copy where both run the same way).
 */
function union(pieces: readonly Piece[]): Tagged[][] {
  type Split = { t: number; v: Tagged }
  const splits = pieces.map((piece) => piece.vertices.map((): Split[] => []))
  const edge = (piece: Piece, e: number) =>
    [piece.vertices[e]!, piece.vertices[(e + 1) % piece.vertices.length]!] as const

  pieces.forEach((pi, i) =>
    pieces.forEach((pj, j) => {
      if (j <= i) return
      pi.vertices.forEach((_, e) =>
        pj.vertices.forEach((_, f) => {
          const [a, b] = edge(pi, e)
          const [c, d] = edge(pj, f)
          const r = sub(b.p, a.p)
          const s = sub(d.p, c.p)
          const denom = cross(r, s)
          if (Math.abs(denom) > EPS) {
            const t = cross(sub(c.p, a.p), s) / denom
            const u = cross(sub(c.p, a.p), r) / denom
            if (t > EPS && t < 1 - EPS && u > EPS && u < 1 - EPS) {
              const v = { p: add(a.p, r, t), anchors: pi.edges[e] ?? pj.edges[f] }
              splits[i]![e]!.push({ t, v })
              splits[j]![f]!.push({ t: u, v })
            }
          }
          // Where an end of one edge touches the other part-way along.
          const touch = (into: Split[], [p, q]: readonly [Tagged, Tagged], end: Tagged) => {
            const pq = sub(q.p, p.p)
            const length = Math.hypot(pq.x, pq.y)
            const t = ((end.p.x - p.p.x) * pq.x + (end.p.y - p.p.y) * pq.y) / length ** 2
            if (t > EPS && t < 1 - EPS && Math.abs(cross(pq, sub(end.p, p.p))) / length < EPS) {
              into.push({ t, v: end })
            }
          }
          for (const end of [c, d]) touch(splits[i]![e]!, [a, b], end)
          for (const end of [a, b]) touch(splits[j]![f]!, [c, d], end)
        }),
      )
    }),
  )

  /** Where `m` is against `piece`: inside, outside, or on an edge (its direction). */
  const locate = (m: Point, piece: Piece): 'in' | 'out' | Point => {
    let on: Point | null = null
    for (let f = 0; f < piece.vertices.length; f++) {
      const [c, d] = edge(piece, f)
      const cd = sub(d.p, c.p)
      const side = cross(cd, sub(m, c.p)) / Math.hypot(cd.x, cd.y)
      if (side < -EPS) return 'out'
      if (side <= EPS) on = cd
    }
    return on ?? 'in'
  }

  const segments: { from: Tagged; to: Tagged; anchors?: Pair }[] = []
  pieces.forEach((piece, i) =>
    piece.vertices.forEach((_, e) => {
      const [a, b] = edge(piece, e)
      const stops = [a, ...splits[i]![e]!.sort((x, y) => x.t - y.t).map((s) => s.v), b]
      for (let k = 0; k + 1 < stops.length; k++) {
        const from = stops[k]!
        const to = stops[k + 1]!
        const run = sub(to.p, from.p)
        if (Math.hypot(run.x, run.y) < EPS) continue
        const m = add(from.p, run, 0.5)
        const kept = pieces.every((other, j) => {
          if (j === i) return true
          const where = locate(m, other)
          if (where === 'out') return true
          if (where === 'in') return false
          return where.x * run.x + where.y * run.y > 0 && j > i
        })
        if (kept) segments.push({ from, to, anchors: piece.edges[e] })
      }
    }),
  )

  // Chain the segments into rings.
  const key = ({ p }: Tagged) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`
  const leaving = new Map<string, number[]>()
  segments.forEach((s, k) => leaving.set(key(s.from), [...(leaving.get(key(s.from)) ?? []), k]))
  const used = new Set<number>()
  const rings: Tagged[][] = []
  segments.forEach((_, first) => {
    if (used.has(first)) return
    const ring: Tagged[] = []
    let k: number | undefined = first
    let previous: Pair | undefined = segments[first]!.anchors
    while (k !== undefined && !used.has(k)) {
      used.add(k)
      const s: (typeof segments)[number] = segments[k]!
      ring.push({ p: s.from.p, anchors: s.from.anchors ?? previous ?? s.anchors })
      previous = s.anchors
      k = leaving.get(key(s.to))?.find((next) => !used.has(next) || next === first)
      if (k === first) {
        rings.push(ring)
        return
      }
    }
  })
  return rings.map((ring) => ring.map(({ p, anchors }) => (anchors ? { p, anchors } : { p })))
}

/** Rings with fewer vertices than this get extra ones, to drag a tube's bend from. */
const MIN_RING_VERTICES = 12

/**
 * Splits the longest edge at its middle until the ring has enough vertices,
 * anchoring the new one with its ends when they share a pair.
 */
function withHandles(ring: Tagged[]): Tagged[] {
  let out = ring
  while (out.length < MIN_RING_VERTICES) {
    const spans = out.map(({ p }, i) => {
      const to = out[(i + 1) % out.length]!.p
      return Math.hypot(to.x - p.x, to.y - p.y)
    })
    const longest = spans.indexOf(Math.max(...spans))
    const from = out[longest]!
    const to = out[(longest + 1) % out.length]!
    const shared = from.anchors && to.anchors && from.anchors.join() === to.anchors.join()
    const middle = add(from.p, sub(to.p, from.p), 0.5)
    out = [
      ...out.slice(0, longest + 1),
      shared ? { p: middle, anchors: from.anchors } : { p: middle },
      ...out.slice(longest + 1),
    ]
  }
  return out
}

/** Drops vertices that sit (within half a mm) on the line through their neighbours. */
function simplify(ring: Tagged[]): Tagged[] {
  let out = ring
  for (let changed = true; changed && out.length > 3;) {
    changed = false
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const a = out[(i + out.length - 1) % out.length]!.p
      const b = out[i]!.p
      const c = out[(i + 1) % out.length]!.p
      const ac = sub(c, a)
      const length = Math.hypot(ac.x, ac.y)
      const off =
        length < EPS ? Math.hypot(b.x - a.x, b.y - a.y) : Math.abs(cross(ac, sub(b, a))) / length
      if (off < 0.5) {
        out = out.filter((_, j) => j !== i)
        changed = true
      }
    }
  }
  return out
}
