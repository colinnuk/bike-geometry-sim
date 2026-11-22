import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { Point } from '../../geometry/solve'
import {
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
  /** Landmark and clicked markers can be dragged; typed and fitted ones show where the fit put them. */
  kind: 'landmark' | 'clicked' | 'typed' | 'fitted'
}

interface Props {
  image: ImageBitmap | null
  /** Changing this refits the view to the photo. */
  photoSize: { width: number; height: number } | null
  markers: readonly Marker[]
  /** Pairs of photo pixels to join, e.g. a click to where the fit moved it. */
  links?: readonly [Point, Point][]
  /** When set, a click on the photo (away from a marker) places it here. */
  armed: string | null
  onPlace: (at: Point) => void
  onDrag: (id: string, at: Point) => void
}

const HIT_RADIUS = 8
const BUTTON_ZOOM = 1.5
const COLOURS: Record<Marker['kind'], string> = {
  landmark: '#ea580c',
  clicked: '#2563eb',
  typed: '#7c3aed',
  fitted: '#16a34a',
}

type Gesture = { kind: 'drag'; id: string; grab: Point } | { kind: 'pan'; last: Point }

/** The photo with zoom, pan, point placement and marker dragging. */
export default function TraceCanvas({
  image,
  photoSize,
  markers,
  links = [],
  armed,
  onPlace,
  onDrag,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState<{ width: number; height: number; dpr: number } | null>(null)
  const [view, setView] = useState<PhotoView>(UNIT_VIEW)
  const [gesture, setGesture] = useState<Gesture | null>(null)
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

  // Fit once per photo, as soon as the canvas has a size; zoom and pan are kept after that.
  if (photoSize && size && fittedFor !== photoSize) {
    setFittedFor(photoSize)
    setView(fitPhoto(photoSize, size))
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
      } else {
        ctx.arc(x, y, 6, 0, 2 * Math.PI)
        ctx.stroke()
      }
      if (marker.kind !== 'fitted') ctx.fillText(marker.label, x + 9, y - 7)
    }
  }, [image, markers, links, size, view])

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
    let best: { marker: Marker; distance: number } | null = null
    for (const marker of markers) {
      if (marker.kind !== 'landmark' && marker.kind !== 'clicked') continue
      const p = toScreen(view, marker.at)
      const distance = Math.hypot(p.x - at.x, p.y - at.y)
      if (distance <= HIT_RADIUS && (!best || distance < best.distance)) best = { marker, distance }
    }
    return best?.marker ?? null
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
            gesture?.kind === 'pan' ? 'grabbing' : gesture ? 'move' : armed ? 'crosshair' : 'grab',
        }}
        onPointerDown={(event) => {
          const at = pointerAt(event)
          event.currentTarget.setPointerCapture?.(event.pointerId)
          if (event.button === 0) {
            const marker = markerAt(at)
            if (marker) {
              const p = toScreen(view, marker.at)
              setGesture({ kind: 'drag', id: marker.id, grab: { x: p.x - at.x, y: p.y - at.y } })
              return
            }
            if (armed) {
              onPlace(toPhoto(view, at))
              return
            }
          }
          setGesture({ kind: 'pan', last: at })
        }}
        onPointerMove={(event) => {
          if (!gesture) return
          const at = pointerAt(event)
          if (gesture.kind === 'drag') {
            onDrag(
              gesture.id,
              toPhoto(view, { x: at.x + gesture.grab.x, y: at.y + gesture.grab.y }),
            )
          } else {
            setView((v) => panBy(v, { x: at.x - gesture.last.x, y: at.y - gesture.last.y }))
            setGesture({ kind: 'pan', last: at })
          }
        }}
        onPointerUp={() => setGesture(null)}
        onPointerCancel={() => setGesture(null)}
      />
      <div className="absolute top-2 right-2 flex gap-1">
        <button
          type="button"
          className="rounded border border-slate-300 bg-white px-2 text-sm hover:bg-slate-100"
          onClick={() => setView((v) => zoomAt(v, BUTTON_ZOOM, centre))}
        >
          Zoom in
        </button>
        <button
          type="button"
          className="rounded border border-slate-300 bg-white px-2 text-sm hover:bg-slate-100"
          onClick={() => setView((v) => zoomAt(v, 1 / BUTTON_ZOOM, centre))}
        >
          Zoom out
        </button>
        <button
          type="button"
          disabled={!photoSize || !size}
          className="rounded border border-slate-300 bg-white px-2 text-sm enabled:hover:bg-slate-100 disabled:opacity-50"
          onClick={() => photoSize && size && setView(fitPhoto(photoSize, size))}
        >
          Fit photo
        </button>
      </div>
      {armed && (
        <p className="pointer-events-none absolute bottom-2 left-2 rounded bg-white/80 px-2 py-1 text-sm">
          Click the photo to place {armed}. Drag to pan, scroll to zoom.
        </p>
      )}
    </div>
  )
}
