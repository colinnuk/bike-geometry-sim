import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { draw, type LinkageDrawing } from '../drawing/draw'
import {
  bikeBounds,
  hitTest,
  toWorld,
  updateViewport,
  type Bounds,
  type CanvasSize,
  type Handle,
  type ViewState,
} from '../drawing/viewport'
import type { BikePoints, Point } from '../geometry/solve'

const FIT = { padding: 32 }

interface Props {
  points: BikePoints
  /** The rear linkage, for a full-suspension bike. */
  linkage?: LinkageDrawing | null
  /** Draws the linkage's virtual pivot over the bike; it never counts toward the fit. */
  showVirtualPivot?: boolean
  /** What the view fits; defaults to `points`' own bounds. */
  bounds?: Bounds
  /** Changing this refits the view (e.g. the selected bike's id). */
  fitKey?: unknown
  /** Points the pointer can drag, in the ground stance; none by default. */
  handles?: readonly Handle[]
  /** Called on every move of a drag with the handle's id and the pointer in the ground stance. */
  onDrag?: (id: string, at: Point) => void
  /** DOM overlay drawn over the canvas (e.g. travel readouts). */
  children?: ReactNode
}

/** Thin canvas wrapper: sizes the backing store, observes resizes, calls draw. */
export default function BikeCanvas({
  points,
  linkage = null,
  showVirtualPivot = false,
  bounds,
  fitKey,
  handles = [],
  onDrag,
  children,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewRef = useRef<ViewState | null>(null)
  const [size, setSize] = useState<CanvasSize | null>(null)
  /** The handle being dragged; the viewport holds still until it's let go. */
  const [dragging, setDragging] = useState<string | null>(null)
  const [hovering, setHovering] = useState(false)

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

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !size || size.width <= 0 || size.height <= 0) return
    const backingWidth = Math.round(size.width * size.dpr)
    const backingHeight = Math.round(size.height * size.dpr)
    if (canvas.width !== backingWidth) canvas.width = backingWidth
    if (canvas.height !== backingHeight) canvas.height = backingHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    // A drag holds the viewport still (no refit, no re-centring) so the pivot stays under the pointer.
    const held = viewRef.current?.viewport
    const frozen =
      dragging !== null &&
      held?.cssWidth === size.width &&
      held.cssHeight === size.height &&
      held.dpr === size.dpr
    if (!frozen) {
      viewRef.current = updateViewport(
        viewRef.current,
        bounds ?? bikeBounds(points),
        size,
        fitKey,
        FIT,
      )
    }
    draw(ctx, points, viewRef.current!.viewport, linkage, { virtualPivot: showVirtualPivot })
  }, [points, linkage, showVirtualPivot, bounds, size, fitKey, dragging])

  const pointerAt = (event: PointerEvent<HTMLCanvasElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  const handleAt = (event: PointerEvent<HTMLCanvasElement>) => {
    const viewport = viewRef.current?.viewport
    return viewport && onDrag ? hitTest(viewport, handles, pointerAt(event)) : null
  }

  return (
    <div ref={containerRef} className="relative min-h-0 min-w-0 flex-1">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Bike side view"
        className="absolute inset-0 h-full w-full touch-none"
        style={{ cursor: dragging ? 'grabbing' : hovering ? 'grab' : undefined }}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          const id = handleAt(event)
          if (!id) return
          event.currentTarget.setPointerCapture?.(event.pointerId)
          setDragging(id)
        }}
        onPointerMove={(event) => {
          const viewport = viewRef.current?.viewport
          if (dragging && viewport && onDrag) {
            onDrag(dragging, toWorld(viewport, pointerAt(event)))
          } else {
            setHovering(handleAt(event) !== null)
          }
        }}
        onPointerUp={() => setDragging(null)}
        onPointerCancel={() => setDragging(null)}
      />
      {/* The readout stays a light box with dark text in both themes: no dark: partners. */}
      {children && (
        <div className="pointer-events-none absolute top-2 left-2 flex flex-col gap-0.5 rounded bg-white/80 px-2 py-1 text-sm text-slate-900 tabular-nums">
          {children}
        </div>
      )}
    </div>
  )
}
