/**
 * Pure viewport maths: fit the bike's bounding box to a canvas and keep the
 * scale stable while the rider edits.
 *
 * World coordinates are the solver's ground-stance frame (mm, y up). Screen
 * coordinates are CSS pixels (y down). The device pixel ratio is applied
 * separately as the backing-store transform.
 */

import type { BikePoints, Point } from '../geometry/solve'
import { cockpitBars } from './parts'

export interface Bounds {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

export interface CanvasSize {
  /** CSS pixels. */
  width: number
  /** CSS pixels. */
  height: number
  dpr: number
}

export interface FitOptions {
  /** CSS pixels of space kept around the bike. */
  padding: number
}

export interface Viewport {
  cssWidth: number
  cssHeight: number
  dpr: number
  /** CSS pixels per mm. */
  scale: number
  /** Screen x of world x = 0. */
  offsetX: number
  /** Screen y of world y = 0 (the ground). */
  offsetY: number
}

export interface ViewState {
  viewport: Viewport
  fitKey: unknown
}

export function toScreen(viewport: Viewport, p: Point): Point {
  return { x: viewport.offsetX + p.x * viewport.scale, y: viewport.offsetY - p.y * viewport.scale }
}

/** The inverse of `toScreen`: a CSS-pixel point back to world mm. */
export function toWorld(viewport: Viewport, p: Point): Point {
  return {
    x: (p.x - viewport.offsetX) / viewport.scale,
    y: (viewport.offsetY - p.y) / viewport.scale,
  }
}

/** How close (CSS px) the pointer must be to a handle to grab it. */
export const HIT_RADIUS = 8

export interface Handle {
  id: string
  /** World coordinates. */
  at: Point
}

/** The id of the handle nearest `screen` within `radius` CSS px, or null. */
export function hitTest(
  viewport: Viewport,
  handles: readonly Handle[],
  screen: Point,
  radius = HIT_RADIUS,
): string | null {
  let best: string | null = null
  let bestDistance = radius
  for (const handle of handles) {
    const at = toScreen(viewport, handle.at)
    const distance = Math.hypot(at.x - screen.x, at.y - screen.y)
    if (distance <= bestDistance) {
      best = handle.id
      bestDistance = distance
    }
  }
  return best
}

/** Both tyres, the frame, the cockpit and saddle (stroke widths included) and the ground. */
export function bikeBounds(points: BikePoints): Bounds {
  const { rearAxle, frontAxle, rearRadius, frontRadius } = points
  const cockpit = cockpitBars(points).flatMap(({ from, to, width }) =>
    [from, to].map((p) => ({ p, pad: width / 2 })),
  )
  const xs = [
    rearAxle.x - rearRadius,
    rearAxle.x + rearRadius,
    frontAxle.x - frontRadius,
    frontAxle.x + frontRadius,
    points.headTubeTop.x,
    points.seatTubeTop.x,
    ...cockpit.flatMap(({ p, pad }) => [p.x - pad, p.x + pad]),
  ]
  const ys = [
    0,
    rearAxle.y + rearRadius,
    frontAxle.y + frontRadius,
    points.headTubeTop.y,
    points.seatTubeTop.y,
    ...cockpit.map(({ p, pad }) => p.y + pad),
  ]
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  }
}

/**
 * The union of several poses' bounds (e.g. top-out and fully compressed) and
 * any traces drawn with them (e.g. axle paths); null with no poses.
 */
export function envelopeBounds(poses: BikePoints[], traces: Point[][] = []): Bounds | null {
  if (poses.length === 0) return null
  const all = [
    ...poses.map(bikeBounds),
    ...traces.flat().map((p) => ({ minX: p.x, maxX: p.x, minY: p.y, maxY: p.y })),
  ]
  return {
    minX: Math.min(...all.map((b) => b.minX)),
    maxX: Math.max(...all.map((b) => b.maxX)),
    minY: Math.min(...all.map((b) => b.minY)),
    maxY: Math.max(...all.map((b) => b.maxY)),
  }
}

function centred(bounds: Bounds, canvas: CanvasSize, scale: number): Viewport {
  const midX = (bounds.minX + bounds.maxX) / 2
  const midY = (bounds.minY + bounds.maxY) / 2
  return {
    cssWidth: canvas.width,
    cssHeight: canvas.height,
    dpr: canvas.dpr,
    scale,
    offsetX: canvas.width / 2 - midX * scale,
    offsetY: canvas.height / 2 + midY * scale,
  }
}

/** The largest scale that fits `bounds` inside the canvas with padding, centred. */
export function fitViewport(bounds: Bounds, canvas: CanvasSize, opts: FitOptions): Viewport {
  const w = Math.max(bounds.maxX - bounds.minX, 1)
  const h = Math.max(bounds.maxY - bounds.minY, 1)
  const availW = Math.max(canvas.width - 2 * opts.padding, 1)
  const availH = Math.max(canvas.height - 2 * opts.padding, 1)
  return centred(bounds, canvas, Math.min(availW / w, availH / h))
}

function overflows(bounds: Bounds, canvas: CanvasSize, scale: number, margin: number): boolean {
  return (
    (bounds.maxX - bounds.minX) * scale > canvas.width - 2 * margin ||
    (bounds.maxY - bounds.minY) * scale > canvas.height - 2 * margin
  )
}

/**
 * Fixed-scale policy. The scale is set on the first fit and kept while the
 * geometry changes, so a longer bike looks longer. It refits when the canvas
 * size or `fitKey` changes, or when the bike would come within half the
 * padding of the canvas edge.
 */
export function updateViewport(
  prev: ViewState | null,
  bounds: Bounds,
  canvas: CanvasSize,
  fitKey: unknown,
  opts: FitOptions,
): ViewState {
  const keep =
    prev !== null &&
    prev.fitKey === fitKey &&
    prev.viewport.cssWidth === canvas.width &&
    prev.viewport.cssHeight === canvas.height &&
    prev.viewport.dpr === canvas.dpr &&
    !overflows(bounds, canvas, prev.viewport.scale, opts.padding / 2)
  const viewport = keep
    ? centred(bounds, canvas, prev.viewport.scale)
    : fitViewport(bounds, canvas, opts)
  return { viewport, fitKey }
}
