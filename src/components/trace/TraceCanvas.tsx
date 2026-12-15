import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { smoothRing } from '../../drawing/draw'
import type { Point } from '../../geometry/solve'
import {
  boundsOf,
  fitBox,
  fitPhoto,
  panBy,
  toPhoto,
  toScreen,
  UNIT_VIEW,
  zoomAt,
  type PhotoView,
} from '../../tracing/photo'

export interface Marker {
  id: string
  /** Photo pixels. */
  at: Point
  label: string
  /**
   * Landmark, clicked, ghost, vertex and midpoint markers can be dragged; typed
   * and fitted ones show where the fit put them. Dragging a midpoint inserts a
   * vertex. A ghost is a point still to place, drawn faded and hollow.
   */
  kind: 'landmark' | 'clicked' | 'ghost' | 'typed' | 'fitted' | 'vertex' | 'midpoint'
  /** A vertex drawn as selected. */
  selected?: boolean
}

/** An outline's smoothed fill: element 0 the path, the rest holes, in photo pixels. */
export interface Shape {
  rings: readonly (readonly Point[])[]
  /** Being edited: drawn stronger. */
  selected: boolean
}

interface Props {
  image: ImageBitmap | null
  /** Changing this refits the view to the photo. */
  photoSize: { width: number; height: number } | null
  markers: readonly Marker[]
  /** Pairs of photo pixels to join, e.g. a click to where the fit moved it. */
  links?: readonly [Point, Point][]
  shapes?: readonly Shape[]
  /** An outline ring being clicked out, drawn as an open polyline. */
  draft?: readonly Point[] | null
  /** When set, a click on the photo (away from a marker) places it here. */
  armed: string | null
  /** Markers can't be grabbed, so every click places (as when clicking out an outline). */
  placeOnly?: boolean
  onPlace: (at: Point) => void
  /** A marker is grabbed; returns the id to drag from here on (by default the one grabbed). */
  onGrab?: (id: string) => string
  onDrag: (id: string, at: Point) => void
  /** A marker pressed and let go without moving. */
  onTap?: (id: string) => void
  /** A drag begins (before `onGrab`) and ends, so its edits can be grouped. */
  onDragStart?: () => void
  onDragEnd?: () => void
}

const HIT_RADIUS = 8
/** How much further (CSS px) a ghost can be than the nearest marker and still be grabbed. */
const GHOST_TIE = 1
const BUTTON_ZOOM = 1.5
const COLOURS: Record<Marker['kind'], string> = {
  landmark: '#ea580c',
  clicked: '#2563eb',
  ghost: '#94a3b8',
  typed: '#7c3aed',
  fitted: '#16a34a',
  vertex: '#0f766e',
  midpoint: '#0f766e',
}
const DRAGGABLE: ReadonlySet<Marker['kind']> = new Set([
  'landmark',
  'clicked',
  'ghost',
  'vertex',
  'midpoint',
])
/** The magnifier shown while placing or dragging: its zoom over the view, size and offset from the cursor (CSS px). */
const LOUPE_ZOOM = 3.5
const LOUPE_RADIUS = 60
const LOUPE_OFFSET = 80
/** The crosshair stops short of the centre, so the pixel under it stays visible. */
const CROSSHAIR_GAP = 4
const SHAPE_FILL = { idle: 'rgba(51, 65, 85, 0.3)', selected: 'rgba(15, 118, 110, 0.35)' }
const SHAPE_EDGE = { idle: '#334155', selected: '#0f766e' }

/** How far (CSS px) a press can move and still be a click that places, not a pan. */
const TAP_SLOP = 4

type Gesture =
  | { kind: 'drag'; id: string; grab: Point; moved: boolean }
  /** `place`: where an armed press lands in the photo, until it moves far enough to pan instead. */
  | { kind: 'pan'; last: Point; start: Point; place: Point | null }

/** Up and right of the cursor, flipped to whichever side keeps the loupe on the canvas. */
function loupeCentre(cursor: Point, canvas: { width: number; height: number }): Point {
  const fits = (v: number, max: number) => v - LOUPE_RADIUS >= 0 && v + LOUPE_RADIUS <= max
  const x = cursor.x + LOUPE_OFFSET
  const y = cursor.y - LOUPE_OFFSET
  return {
    x: fits(x, canvas.width) ? x : cursor.x - LOUPE_OFFSET,
    y: fits(y, canvas.height) ? y : cursor.y + LOUPE_OFFSET,
  }
}

/** The photo with zoom, pan, point placement and marker dragging. */
export default function TraceCanvas({
  image,
  photoSize,
  markers,
  links = [],
  shapes = [],
  draft = null,
  armed,
  placeOnly = false,
  onPlace,
  onGrab = (id) => id,
  onDrag,
  onTap,
  onDragStart,
  onDragEnd,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState<{ width: number; height: number; dpr: number } | null>(null)
  const [view, setView] = useState<PhotoView>(UNIT_VIEW)
  const [gesture, setGesture] = useState<Gesture | null>(null)
  /** The pointer over the canvas, in CSS px, or null once it leaves. */
  const [hover, setHover] = useState<Point | null>(null)
  const [fittedFor, setFittedFor] = useState<Props['photoSize']>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      setSize({ width, height, dpr: window.devicePixelRatio || 1 })
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [])

  const [framedTrace, setFramedTrace] = useState(false)

  // Without a photo (a bike file or template opened first), "fit" frames the traced points instead.
  const traceBox = photoSize
    ? null
    : boundsOf([...markers.map((m) => m.at), ...shapes.flatMap((s) => s.rings.flat())])
  const fitView = (canvas: { width: number; height: number }) =>
    photoSize ? fitPhoto(photoSize, canvas) : traceBox ? fitBox(traceBox, canvas) : null

  // Fit once per photo, as soon as the canvas has a size; zoom and pan are kept after that.
  if (photoSize && size && fittedFor !== photoSize) {
    setFittedFor(photoSize)
    setView(fitPhoto(photoSize, size))
  } else if (!photoSize && traceBox && size && !framedTrace) {
    setFramedTrace(true)
    setView(fitBox(traceBox, size))
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !size || size.width <= 0 || size.height <= 0) return
    const { dpr } = size
    const backingWidth = Math.round(size.width * dpr)
    const backingHeight = Math.round(size.height * dpr)
    if (canvas.width !== backingWidth) canvas.width = backingWidth
    if (canvas.height !== backingHeight) canvas.height = backingHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.fillStyle = '#e2e8f0'
    ctx.fillRect(0, 0, size.width, size.height)
    if (image) {
      const s = dpr * view.scale
      ctx.setTransform(s, 0, 0, s, dpr * view.offset.x, dpr * view.offset.y)
      ctx.drawImage(image, 0, 0)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    ctx.lineWidth = 1
    for (const shape of shapes) {
      const style = shape.selected ? 'selected' : 'idle'
      ctx.fillStyle = SHAPE_FILL[style]
      ctx.strokeStyle = SHAPE_EDGE[style]
      ctx.beginPath()
      for (const ring of shape.rings)
        smoothRing(
          ctx,
          ring.map((p) => toScreen(view, p)),
        )
      ctx.fill('evenodd')
      ctx.stroke()
    }
    if (draft && draft.length > 0) {
      ctx.strokeStyle = COLOURS.vertex
      ctx.fillStyle = COLOURS.vertex
      ctx.beginPath()
      draft.forEach((p, i) => {
        const { x, y } = toScreen(view, p)
        if (i === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      })
      ctx.stroke()
      for (const p of draft) {
        const { x, y } = toScreen(view, p)
        ctx.fillRect(x - 3, y - 3, 6, 6)
      }
    }

    ctx.lineWidth = 1.5
    ctx.strokeStyle = COLOURS.fitted
    for (const [a, b] of links) {
      const p = toScreen(view, a)
      const q = toScreen(view, b)
      ctx.beginPath()
      ctx.moveTo(p.x, p.y)
      ctx.lineTo(q.x, q.y)
      ctx.stroke()
    }
    ctx.font = '12px system-ui, sans-serif'
    for (const marker of markers) {
      const { x, y } = toScreen(view, marker.at)
      const colour = COLOURS[marker.kind]
      ctx.strokeStyle = colour
      ctx.fillStyle = colour
      ctx.beginPath()
      if (marker.kind === 'landmark') {
        ctx.rect(x - 5, y - 5, 10, 10)
        ctx.moveTo(x - 9, y)
        ctx.lineTo(x + 9, y)
        ctx.moveTo(x, y - 9)
        ctx.lineTo(x, y + 9)
        ctx.stroke()
      } else if (marker.kind === 'fitted') {
        ctx.arc(x, y, 3, 0, 2 * Math.PI)
        ctx.fill()
      } else if (marker.kind === 'vertex') {
        const r = marker.selected ? 5 : 4
        ctx.rect(x - r, y - r, 2 * r, 2 * r)
        if (marker.selected) ctx.fill()
        else ctx.stroke()
      } else if (marker.kind === 'midpoint') {
        ctx.arc(x, y, 3, 0, 2 * Math.PI)
        ctx.stroke()
      } else if (marker.kind === 'ghost') {
        ctx.setLineDash([3, 3])
        ctx.arc(x, y, 6, 0, 2 * Math.PI)
        ctx.stroke()
        ctx.setLineDash([])
      } else {
        ctx.arc(x, y, 6, 0, 2 * Math.PI)
        ctx.stroke()
      }
      if (marker.label && marker.kind !== 'fitted') ctx.fillText(marker.label, x + 9, y - 7)
    }

    // The loupe magnifies where a click or drag would put the point.
    const dragging = gesture?.kind === 'drag' ? gesture : null
    if (image && hover && (armed || dragging)) {
      const at = dragging ? { x: hover.x + dragging.grab.x, y: hover.y + dragging.grab.y } : hover
      const focus = toPhoto(view, at)
      const centre = loupeCentre(at, size)
      const scale = view.scale * LOUPE_ZOOM
      ctx.save()
      ctx.beginPath()
      ctx.arc(centre.x, centre.y, LOUPE_RADIUS, 0, 2 * Math.PI)
      ctx.clip()
      ctx.fillStyle = '#e2e8f0'
      ctx.fill()
      ctx.setTransform(
        dpr * scale,
        0,
        0,
        dpr * scale,
        dpr * (centre.x - focus.x * scale),
        dpr * (centre.y - focus.y * scale),
      )
      ctx.drawImage(image, 0, 0)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.restore()

      ctx.lineWidth = 1
      ctx.strokeStyle = '#dc2626'
      ctx.beginPath()
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        ctx.moveTo(centre.x + dx * CROSSHAIR_GAP, centre.y + dy * CROSSHAIR_GAP)
        ctx.lineTo(centre.x + dx * LOUPE_RADIUS, centre.y + dy * LOUPE_RADIUS)
      }
      ctx.stroke()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#334155'
      ctx.beginPath()
      ctx.arc(centre.x, centre.y, LOUPE_RADIUS, 0, 2 * Math.PI)
      ctx.stroke()
    }
  }, [image, markers, links, shapes, draft, size, view, armed, gesture, hover])

  // Wheel zoom needs a non-passive listener to stop the page scrolling.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const at = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      setView((v) => zoomAt(v, Math.exp(-event.deltaY * 0.0015), at))
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [])

  const pointerAt = (event: PointerEvent<HTMLCanvasElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  const markerAt = (at: Point) => {
    if (placeOnly) return null
    let best: { marker: Marker; distance: number } | null = null
    for (const marker of markers) {
      if (!DRAGGABLE.has(marker.kind)) continue
      const p = toScreen(view, marker.at)
      const distance = Math.hypot(p.x - at.x, p.y - at.y)
      if (distance > HIT_RADIUS) continue
      // A ghost on top of another marker (the rear axle on its landmark) is grabbed first: it's what's left to place.
      const closer = !best || distance < best.distance
      const tie = best && marker.kind === 'ghost' && distance - best.distance < GHOST_TIE
      if (closer || tie) best = { marker, distance }
    }
    return best?.marker ?? null
  }
  /** A press let go; a cancelled one (the browser took the pointer) is never a tap. */
  const endGesture = (cancelled: boolean) => {
    if (gesture?.kind === 'drag') {
      onDragEnd?.()
      if (!gesture.moved && !cancelled) onTap?.(gesture.id)
    }
    if (gesture?.kind === 'pan' && gesture.place && !cancelled) onPlace(gesture.place)
    setGesture(null)
  }
  const centre = size ? { x: size.width / 2, y: size.height / 2 } : { x: 0, y: 0 }

  return (
    <div ref={containerRef} className="relative min-h-0 min-w-0 flex-1">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Photo being traced"
        className="absolute inset-0 h-full w-full touch-none"
        style={{
          cursor:
            gesture?.kind === 'pan' && !gesture.place
              ? 'grabbing'
              : gesture?.kind === 'drag'
                ? 'move'
                : armed
                  ? 'crosshair'
                  : 'grab',
        }}
        onPointerDown={(event) => {
          const at = pointerAt(event)
          setHover(at)
          event.currentTarget.setPointerCapture?.(event.pointerId)
          if (event.button === 0) {
            const marker = markerAt(at)
            if (marker) {
              onDragStart?.()
              const p = toScreen(view, marker.at)
              setGesture({
                kind: 'drag',
                id: onGrab(marker.id),
                grab: { x: p.x - at.x, y: p.y - at.y },
                moved: false,
              })
              return
            }
          }
          // An armed click places on release; dragged, it pans like any other.
          const place = event.button === 0 && armed ? toPhoto(view, at) : null
          setGesture({ kind: 'pan', last: at, start: at, place })
        }}
        onPointerMove={(event) => {
          const at = pointerAt(event)
          // Only the loupe needs it, so an idle pointer doesn't redraw the photo on every move.
          if (armed || gesture?.kind === 'drag') setHover(at)
          else if (hover) setHover(null)
          if (!gesture) return
          if (gesture.kind === 'drag') {
            if (!gesture.moved) setGesture({ ...gesture, moved: true })
            onDrag(
              gesture.id,
              toPhoto(view, { x: at.x + gesture.grab.x, y: at.y + gesture.grab.y }),
            )
          } else {
            const { start } = gesture
            if (gesture.place && Math.hypot(at.x - start.x, at.y - start.y) < TAP_SLOP) return
            setView((v) => panBy(v, { x: at.x - gesture.last.x, y: at.y - gesture.last.y }))
            setGesture({ kind: 'pan', last: at, start, place: null })
          }
        }}
        onPointerUp={() => endGesture(false)}
        onPointerCancel={() => endGesture(true)}
        onPointerLeave={() => setHover(null)}
      />
      <div className="absolute top-2 right-2 flex gap-1">
        <button
          type="button"
          className="rounded border border-slate-300 bg-white px-2 text-sm hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:hover:bg-slate-800"
          onClick={() => setView((v) => zoomAt(v, BUTTON_ZOOM, centre))}
        >
          Zoom in
        </button>
        <button
          type="button"
          className="rounded border border-slate-300 bg-white px-2 text-sm hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:hover:bg-slate-800"
          onClick={() => setView((v) => zoomAt(v, 1 / BUTTON_ZOOM, centre))}
        >
          Zoom out
        </button>
        <button
          type="button"
          disabled={!size || (!photoSize && !traceBox)}
          className="rounded border border-slate-300 bg-white px-2 text-sm enabled:hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:enabled:hover:bg-slate-800"
          onClick={() => {
            const next = size && fitView(size)
            if (next) setView(next)
          }}
        >
          {photoSize ? 'Fit photo' : 'Fit trace'}
        </button>
      </div>
      {/* The caption stays a light box with dark text in both themes: no dark: partners. */}
      {armed && (
        <p className="pointer-events-none absolute bottom-2 left-2 rounded bg-white/80 px-2 py-1 text-sm text-slate-900">
          Click the photo to place {armed}. Drag to pan, scroll to zoom.
        </p>
      )}
    </div>
  )
}
