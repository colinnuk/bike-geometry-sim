/**
 * Pure canvas drawing of the bike side-on. Takes the solver's points (world mm,
 * y up) and a viewport, and issues 2D context calls in CSS pixels.
 *
 * Tubes, links and plates are thick round-capped strokes (plates also filled),
 * pivots are circles with a contrasting centre, the fork is drawn as sliding
 * lowers and stanchions, and the chain as arcs round its sprockets joined by
 * tangent segments. The wheels, the cockpit, and the shock (a coil
 * or an air can, as the working copy's spring) come from `parts`. Bodies with a silhouette are drawn as
 * that instead: a smooth closed outline, filled even-odd so holes show.
 */

import type { BikePoints, Point } from '../geometry/solve'
import type { ChainWrap } from '../suspension/kinematics'
import { cockpitParts, shockParts, wheelsOf, type Bar, type ShockInput } from './parts'
import { toScreen, type Viewport } from './viewport'
import { drawVirtualPivot, type VirtualPivotDrawing } from './virtualPivot'

const COLOURS = {
  // slate-500: reads on the white page and on the dark theme's slate-300 drawing panel.
  ground: '#64748b',
  tyre: '#1e293b',
  rim: '#64748b',
  hub: '#334155',
  frame: '#334155',
  link: '#64748b',
  forkLowers: '#1e293b',
  stanchion: '#d4a017',
  shockBody: '#1e293b',
  coil: '#ea580c',
  collar: '#0f172a',
  airCan: '#94a3b8',
  cockpit: '#1e293b',
  axlePath: '#0284c7',
  chain: '#475569',
  pivot: '#0f172a',
  pivotCentre: '#f8fafc',
  outlineFrame: '#334155',
  outlineLink: '#94a3b8',
  outlineEdge: '#0f172a',
}

/** Stroke widths (mm, scaled with the view). */
const WIDTHS = {
  frameTube: 36,
  headTube: 44,
  stay: 22,
  link: 22,
  crown: 40,
  lowers: 30,
  stanchion: 18,
  blade: 24,
  chain: 6,
}

/** Fill for the pivots a flip chip moves. */
export const CHIP_PIVOT_COLOUR = '#db2777'
/** Opacity of the other chip combinations' axle paths. */
const GHOST_ALPHA = 0.35
/** Stanchion (mm) still showing above a suspension fork's lowers at full travel. */
const FORK_SEAL_CLEARANCE = 40
/** A shock's body as a share of its eye-to-eye at full compression. */
const SHOCK_BODY_SHARE = 0.8

/** A full-suspension rear end, in the ground-stance frame (mm, y up). */
export interface LinkageDrawing {
  /** The frame body's points, drawn as a plate in the frame colour. */
  frame: Point[]
  /** Each moving body's points in order; 3+ points close into a plate. */
  bodies: Point[][]
  /**
   * Silhouettes (mm), each its closed path then its holes. Bodies with one are
   * left out of `frame` and `bodies`; a frame silhouette also replaces the
   * front-triangle tubes.
   */
  outlines: { frame: Point[][][]; bodies: Point[][][] }
  /** Pivots no chip moves. */
  pivots: Point[]
  /** Pivots some chip moves, drawn in the highlight colour. */
  chipPivots: Point[]
  /** The shock at its eyes, drawn as the working copy's spring type. */
  shock: ShockInput
  /** The rear axle over the full stroke. */
  axlePath: Point[]
  /** The other chip combinations' axle paths, drawn ghosted. */
  ghostAxlePaths: Point[][]
  /**
   * The main chain's tension run, round the chainring (or a jackshaft's output
   * sprocket), any idler and the cog in order; drawn closed back from the cog.
   */
  chain: ChainWrap[]
  /**
   * A jackshaft's primary chain, from the chainring to its input sprocket;
   * drawn closed the same way. Empty without a jackshaft.
   */
  primaryChain: ChainWrap[]
  /** The rear axle's virtual pivot, drawn only when asked for; absent or null without one. */
  virtualPivot?: VirtualPivotDrawing | null
}

export interface DrawOptions {
  /** Draws the linkage's virtual pivot, its path and the lines that define it, over the bike. */
  virtualPivot?: boolean
}

/** The drawn body length (mm) of a shock: it stops short of the shaft eye at full stroke. */
export function shockBodyLength(shock: { eyeToEye: number; stroke: number }): number {
  return SHOCK_BODY_SHARE * (shock.eyeToEye - shock.stroke)
}

/** A fork's drawn parts, each from its top end down, in the ground stance (mm). */
export interface ForkParts {
  /** The stanchion showing above the lowers; null for a rigid fork. */
  stanchions: [Point, Point] | null
  /** The lowers down the steering axis, or a rigid fork's whole blades. */
  lowers: [Point, Point]
  /** From the foot of the legs out by the offset to the axle. */
  dropout: [Point, Point]
}

/**
 * Splits the fork into stanchions, lowers and dropout. The legs run down the
 * steering axis from the crown, in line with the head tube, and the offset is
 * taken at the bottom: the dropout runs square to the axis out to the axle.
 * The lowers keep a fixed length and ride with the axle, so they slide up the
 * stanchions as the fork compresses.
 */
export function forkParts(points: BikePoints): ForkParts {
  const { crown, frontAxle, headTubeTop, headTubeBottom, forkTravel, forkCompression } = points
  const dx = headTubeBottom.x - headTubeTop.x
  const dy = headTubeBottom.y - headTubeTop.y
  const length = Math.hypot(dx, dy)
  const down = { x: dx / length, y: dy / length }
  const legLength = (frontAxle.x - crown.x) * down.x + (frontAxle.y - crown.y) * down.y
  const footAt = (d: number): Point => ({
    x: crown.x + down.x * (legLength - d),
    y: crown.y + down.y * (legLength - d),
  })
  const foot = footAt(0)
  const dropout: [Point, Point] = [foot, frontAxle]
  if (!(forkTravel > 0)) {
    return { stanchions: null, lowers: [crown, foot], dropout }
  }
  const extended = legLength + forkCompression
  const lowersTop = footAt(Math.max(extended - forkTravel - FORK_SEAL_CLEARANCE, extended / 4))
  return {
    stanchions: [crown, lowersTop],
    lowers: [lowersTop, foot],
    dropout,
  }
}

export function draw(
  ctx: CanvasRenderingContext2D,
  points: BikePoints,
  viewport: Viewport,
  linkage: LinkageDrawing | null = null,
  options: DrawOptions = {},
): void {
  const s = (p: Point) => toScreen(viewport, p)
  const { dpr, cssWidth, cssHeight, scale } = viewport
  const width = (mm: number) => Math.max(1.5, mm * scale)

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cssWidth, cssHeight)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  /** Strokes each segment as one path in `colour` at `mm` wide. */
  const tubes = (colour: string, mm: number, segments: [Point, Point][]) => {
    ctx.beginPath()
    ctx.strokeStyle = colour
    ctx.lineWidth = width(mm)
    for (const [a, b] of segments) {
      const p = s(a)
      const q = s(b)
      ctx.moveTo(p.x, p.y)
      ctx.lineTo(q.x, q.y)
    }
    ctx.stroke()
  }

  // Ground.
  ctx.beginPath()
  ctx.strokeStyle = COLOURS.ground
  ctx.lineWidth = 1
  ctx.moveTo(0, viewport.offsetY)
  ctx.lineTo(cssWidth, viewport.offsetY)
  ctx.stroke()

  // Wheels: the tyre band out to the outer radius, so it sits on the ground, the rim ring and the hub.
  for (const { centre, tyre, rim, hubRadius } of wheelsOf(points)) {
    const c = s(centre)
    for (const [colour, ring] of [
      [COLOURS.tyre, tyre],
      [COLOURS.rim, rim],
    ] as const) {
      ctx.beginPath()
      ctx.strokeStyle = colour
      ctx.lineWidth = ring.width * scale
      ctx.arc(c.x, c.y, ring.radius * scale, 0, Math.PI * 2)
      ctx.stroke()
    }
    ctx.beginPath()
    ctx.fillStyle = COLOURS.hub
    ctx.arc(c.x, c.y, hubRadius * scale, 0, Math.PI * 2)
    ctx.fill()
  }

  if (linkage) {
    drawOutlines(ctx, linkage.outlines, viewport)
    drawRearEnd(ctx, linkage, viewport)
  } else {
    // A rigid rear end: the fixed chainstay and seatstay.
    tubes(COLOURS.frame, WIDTHS.stay, [
      [points.rearAxle, points.bb],
      [points.rearAxle, points.seatTubeTop],
    ])
  }

  // Fork: the steerer down to the crown, the legs on down the steering axis,
  // then the dropout out by the offset to the axle.
  const fork = forkParts(points)
  tubes(COLOURS.forkLowers, WIDTHS.crown, [[points.headTubeBottom, points.crown]])
  if (fork.stanchions) {
    tubes(COLOURS.stanchion, WIDTHS.stanchion, [fork.stanchions])
    tubes(COLOURS.forkLowers, WIDTHS.lowers, [fork.lowers, fork.dropout])
  } else {
    tubes(COLOURS.forkLowers, WIDTHS.blade, [fork.lowers, fork.dropout])
  }

  // The steerer and stem over the fork, and the bar on the stem.
  const cockpit = cockpitParts(points)
  bars(ctx, viewport, COLOURS.cockpit, [cockpit.steerer, cockpit.stem, cockpit.bar])

  // The front frame's tubes, unless a silhouette stands in for them.
  if (!linkage?.outlines.frame.length) {
    tubes(COLOURS.frame, WIDTHS.frameTube, [
      [points.headTubeTop, points.seatTubeTop],
      [points.bb, points.headTubeBottom],
      [points.bb, points.seatTubeTop],
    ])
    tubes(COLOURS.frame, WIDTHS.headTube, [[points.headTubeTop, points.headTubeBottom]])
  }

  if (linkage) drawShockAndPivots(ctx, linkage, viewport)
  if (linkage?.virtualPivot && options.virtualPivot) {
    drawVirtualPivot(ctx, linkage.virtualPivot, linkage.chain, viewport)
  }
}

/** Strokes each part as its own round-capped bar in `colour`. */
function bars(ctx: CanvasRenderingContext2D, viewport: Viewport, colour: string, parts: Bar[]) {
  ctx.strokeStyle = colour
  for (const { from, to, width } of parts) {
    const p = toScreen(viewport, from)
    const q = toScreen(viewport, to)
    ctx.beginPath()
    ctx.lineWidth = Math.max(1.5, width * viewport.scale)
    ctx.moveTo(p.x, p.y)
    ctx.lineTo(q.x, q.y)
    ctx.stroke()
  }
}

/**
 * Adds `ring` (screen points) to the current path as a closed Catmull-Rom
 * curve through every vertex, as one cubic bezier per edge.
 */
export function smoothRing(ctx: CanvasRenderingContext2D, ring: readonly Point[]) {
  const n = ring.length
  const at = (i: number) => ring[(i + n) % n]!
  ctx.moveTo(at(0).x, at(0).y)
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    ctx.bezierCurveTo(
      p1.x + (p2.x - p0.x) / 6,
      p1.y + (p2.y - p0.y) / 6,
      p2.x - (p3.x - p1.x) / 6,
      p2.y - (p3.y - p1.y) / 6,
      p2.x,
      p2.y,
    )
  }
  ctx.closePath()
}

/** Where `smoothRing`'s curve passes halfway between vertex `i` and the next. */
export function smoothMidpoint(ring: readonly Point[], i: number): Point {
  const n = ring.length
  const at = (j: number) => ring[(j + n) % n]!
  const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
  return {
    x: (-p0.x + 9 * p1.x + 9 * p2.x - p3.x) / 16,
    y: (-p0.y + 9 * p1.y + 9 * p2.y - p3.y) / 16,
  }
}

/** The silhouettes, under everything else on the bike: the frame, then the moving bodies. */
function drawOutlines(
  ctx: CanvasRenderingContext2D,
  outlines: LinkageDrawing['outlines'],
  viewport: Viewport,
) {
  ctx.lineWidth = 1
  ctx.strokeStyle = COLOURS.outlineEdge
  for (const [fill, polygons] of [
    [COLOURS.outlineFrame, outlines.frame],
    [COLOURS.outlineLink, outlines.bodies],
  ] as const) {
    ctx.fillStyle = fill
    for (const rings of polygons) {
      ctx.beginPath()
      for (const ring of rings)
        smoothRing(
          ctx,
          ring.map((p) => toScreen(viewport, p)),
        )
      ctx.fill('evenodd')
      ctx.stroke()
    }
  }
}

/** Strokes (and, for 3+ points, closes and fills) a polyline of screen points. */
function body(ctx: CanvasRenderingContext2D, path: Point[]) {
  const [first, ...rest] = path
  if (!first) return
  ctx.beginPath()
  ctx.moveTo(first.x, first.y)
  for (const p of rest) ctx.lineTo(p.x, p.y)
  if (path.length >= 3) {
    ctx.closePath()
    ctx.fill()
  }
  ctx.stroke()
}

/** The axle paths, the chain and the rear bodies: everything under the front frame. */
function drawRearEnd(ctx: CanvasRenderingContext2D, linkage: LinkageDrawing, viewport: Viewport) {
  const s = (p: Point) => toScreen(viewport, p)
  const { scale } = viewport

  const polyline = (path: Point[]) => {
    const [first, ...rest] = path.map(s)
    if (!first) return
    ctx.moveTo(first.x, first.y)
    for (const p of rest) ctx.lineTo(p.x, p.y)
  }

  // Axle paths, under everything else: the other chip combinations ghosted.
  ctx.strokeStyle = COLOURS.axlePath
  if (linkage.ghostAxlePaths.length > 0) {
    ctx.beginPath()
    ctx.globalAlpha = GHOST_ALPHA
    ctx.lineWidth = 1
    for (const path of linkage.ghostAxlePaths) polyline(path)
    ctx.stroke()
    ctx.globalAlpha = 1
  }
  ctx.beginPath()
  ctx.lineWidth = 1.5
  polyline(linkage.axlePath)
  ctx.stroke()

  // Each chain: each arc joins the last with its tangent segment; closing the
  // path returns from the last sprocket to the first.
  for (const run of [linkage.primaryChain, linkage.chain]) {
    if (run.length === 0) continue
    ctx.beginPath()
    ctx.strokeStyle = COLOURS.chain
    ctx.lineWidth = Math.max(1, WIDTHS.chain * scale)
    for (const { centre, radius, from, sweep } of run) {
      const c = s(centre)
      const start = Math.atan2(from.y - centre.y, from.x - centre.x)
      // Screen y points down, so angles flip and counter-clockwise stays counter-clockwise.
      ctx.arc(c.x, c.y, radius * scale, -start, -(start + sweep), sweep > 0)
    }
    ctx.closePath()
    ctx.stroke()
  }

  ctx.lineWidth = Math.max(1.5, WIDTHS.link * scale)
  ctx.strokeStyle = ctx.fillStyle = COLOURS.link
  for (const path of linkage.bodies) body(ctx, path.map(s))
}

/** The frame plate, the shock and the pivots: everything over the front frame. */
function drawShockAndPivots(
  ctx: CanvasRenderingContext2D,
  linkage: LinkageDrawing,
  viewport: Viewport,
) {
  const s = (p: Point) => toScreen(viewport, p)
  const { scale } = viewport

  ctx.lineWidth = Math.max(1.5, WIDTHS.link * scale)
  ctx.strokeStyle = ctx.fillStyle = COLOURS.frame
  body(ctx, linkage.frame.map(s))

  // Shock: the shaft, the damper body and its reservoir, then the coil or the air can over them.
  const shock = shockParts(linkage.shock)
  const bar = (colour: string, part: Bar) => bars(ctx, viewport, colour, [part])
  bar(COLOURS.stanchion, shock.shaft)
  bar(COLOURS.shockBody, shock.reservoir)
  bar(COLOURS.shockBody, shock.body)
  if (shock.sleeve) bar(COLOURS.airCan, shock.sleeve)
  if (shock.coil) {
    const [first, ...rest] = shock.coil.path.map(s)
    ctx.beginPath()
    ctx.strokeStyle = COLOURS.coil
    ctx.lineWidth = Math.max(1, shock.coil.wire * scale)
    ctx.moveTo(first!.x, first!.y)
    for (const p of rest) ctx.lineTo(p.x, p.y)
    ctx.stroke()
    for (const collar of shock.coil.collars) bar(COLOURS.collar, collar)
  }

  // Pivots: filled, so they never count as stroked tyre outlines.
  const circles = (pivots: Point[], colour: string, radius: number) => {
    ctx.fillStyle = colour
    for (const pivot of pivots) {
      const c = s(pivot)
      ctx.beginPath()
      ctx.arc(c.x, c.y, radius, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  const outer = Math.max(3, 9 * scale)
  const centre = Math.max(1.5, 4 * scale)
  circles(linkage.pivots, COLOURS.pivot, outer)
  if (linkage.chipPivots.length > 0) circles(linkage.chipPivots, CHIP_PIVOT_COLOUR, outer)
  circles([...linkage.pivots, ...linkage.chipPivots], COLOURS.pivotCentre, centre)
}
