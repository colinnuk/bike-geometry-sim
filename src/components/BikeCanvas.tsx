import { useEffect, useRef, useState } from 'react'
import { draw } from '../drawing/draw'
import { bikeBounds, updateViewport, type CanvasSize, type ViewState } from '../drawing/viewport'
import type { BikePoints } from '../geometry/solve'

const FIT = { padding: 32 }

interface Props {
  points: BikePoints
  /** Changing this refits the view (e.g. the selected bike's id). */
  fitKey?: unknown
}

/** Thin canvas wrapper: sizes the backing store, observes resizes, calls draw. */
export default function BikeCanvas({ points, fitKey }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewRef = useRef<ViewState | null>(null)
  const [size, setSize] = useState<CanvasSize | null>(null)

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
    viewRef.current = updateViewport(viewRef.current, bikeBounds(points), size, fitKey, FIT)
    draw(ctx, points, viewRef.current.viewport)
  }, [points, size, fitKey])

  return (
    <div ref={containerRef} className="relative min-h-0 min-w-0 flex-1">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label="Bike side view"
        className="absolute inset-0 h-full w-full"
      />
    </div>
  )
}
