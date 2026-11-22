import { GENERIC_TRAIL, GENERIC_TRAIL_SUSPENSION } from '../test/genericTrail'
import { livePose, travelEnvelope } from '../app/appState'
import { initWorkingCopy } from '../editing/workingCopy'
import { solve, type BikePoints, type Geometry } from '../geometry/solve'
import {
  bikeBounds,
  envelopeBounds,
  fitViewport,
  hitTest,
  toScreen,
  toWorld,
  updateViewport,
  type Bounds,
} from './viewport'
import { cockpitParts } from './parts'

function pointsFor(geometry: Geometry): BikePoints {
  const result = solve(geometry)
  if (!result.ok) throw new Error(result.error.message)
  return result.points
}

function screenBox(bounds: Bounds, viewport: ReturnType<typeof fitViewport>) {
  const a = toScreen(viewport, { x: bounds.minX, y: bounds.minY })
  const b = toScreen(viewport, { x: bounds.maxX, y: bounds.maxY })
  return { left: a.x, right: b.x, top: b.y, bottom: a.y }
}

function contains(outer: Bounds, inner: Bounds) {
  return (
    outer.minX <= inner.minX &&
    outer.maxX >= inner.maxX &&
    outer.minY <= inner.minY &&
    outer.maxY >= inner.maxY
  )
}

describe('bikeBounds', () => {
  it('covers both tyres, the seat tube top and the ground', () => {
    const points = pointsFor(GENERIC_TRAIL)
    const bounds = bikeBounds(points)

    expect(bounds.minX).toBeCloseTo(points.rearAxle.x - points.rearRadius)
    expect(bounds.maxX).toBeCloseTo(points.frontAxle.x + points.frontRadius)
    expect(bounds.minY).toBe(0)
    expect(bounds.maxY).toBeGreaterThanOrEqual(points.seatTubeTop.y)
    expect(bounds.maxY).toBeGreaterThanOrEqual(points.headTubeTop.y)
    expect(bounds.maxY).toBeGreaterThanOrEqual(2 * points.frontRadius)
  })
})

describe('envelopeBounds', () => {
  const hardtail: Geometry = {
    ...GENERIC_TRAIL,
    fork: { ...GENERIC_TRAIL.fork, travel: 130 },
  }
  function poseAt(forkCompression: number): BikePoints {
    const result = solve(hardtail, { forkCompression })
    if (!result.ok) throw new Error(result.error.message)
    return result.points
  }
  const topOut = poseAt(0)
  const bottomOut = poseAt(130)

  it('contains every pose, including the fork fully compressed', () => {
    const envelope = envelopeBounds([topOut, bottomOut])!

    expect(contains(envelope, bikeBounds(topOut))).toBe(true)
    expect(contains(envelope, bikeBounds(bottomOut))).toBe(true)
    // Compressing the fork pulls the front wheel back, so the envelope is the
    // top-out bike's width, not the compressed one's.
    expect(envelope.maxX).toBeGreaterThan(bikeBounds(bottomOut).maxX)
  })

  it('is null with no poses', () => {
    expect(envelopeBounds([])).toBeNull()
  })

  it('keeps the viewport fixed while the fork moves through its travel', () => {
    const canvas = { width: 1000, height: 600, dpr: 1 }
    const opts = { padding: 40 }
    const envelope = envelopeBounds([topOut, bottomOut])!
    const first = updateViewport(null, envelope, canvas, 'hardtail', opts)

    // The fit inputs are the same at every slider position, so nothing moves.
    const after = updateViewport(
      first,
      envelopeBounds([topOut, bottomOut])!,
      canvas,
      'hardtail',
      opts,
    )
    expect(after.viewport).toEqual(first.viewport)
    // The compressed bike still fits inside the canvas at that viewport.
    const box = screenBox(bikeBounds(bottomOut), first.viewport)
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(canvas.width)
  })
})

describe('envelopeBounds: full suspension', () => {
  const workingCopy = initWorkingCopy(
    { ...GENERIC_TRAIL, fork: { ...GENERIC_TRAIL.fork, travel: 150 } },
    GENERIC_TRAIL_SUSPENSION,
  )
  const stroke = GENERIC_TRAIL_SUSPENSION.shock.stroke
  function poseAt(front: number, rear: number): BikePoints {
    const pose = livePose(workingCopy, { front, rear })
    if (!pose) throw new Error('no pose')
    return pose.points
  }

  it('contains the stance at top-out, full compression and each end on its own', () => {
    const envelope = envelopeBounds(travelEnvelope(workingCopy).poses)!

    for (const [front, rear] of [
      [0, 0],
      [150, stroke],
      [0, stroke],
      [150, 0],
      [75, stroke / 2],
    ] as const) {
      expect(contains(envelope, bikeBounds(poseAt(front, rear))), `${front}/${rear}`).toBe(true)
    }
  })

  it('contains every chip combination’s axle path at each envelope pose', () => {
    const { poses, traces } = travelEnvelope(workingCopy)
    const envelope = envelopeBounds(poses, traces)!

    for (const [front, rear] of [
      [0, 0],
      [150, stroke],
    ] as const) {
      const linkage = livePose(workingCopy, { front, rear })!.linkage!
      expect(linkage.ghostAxlePaths).toHaveLength(1)
      for (const p of [...linkage.axlePath, ...linkage.ghostAxlePaths.flat()]) {
        expect(p.x).toBeGreaterThanOrEqual(envelope.minX)
        expect(p.x).toBeLessThanOrEqual(envelope.maxX)
        expect(p.y).toBeGreaterThanOrEqual(envelope.minY)
        expect(p.y).toBeLessThanOrEqual(envelope.maxY)
      }
    }
  })

  it('contains the saddle, bar and both tyres, stroke widths included, over the full travel', () => {
    const envelope = envelopeBounds(travelEnvelope(workingCopy).poses)!

    for (let i = 0; i <= 10; i++) {
      const points = poseAt(15 * i, (stroke * i) / 10)
      const { saddle, bar, seatpost } = cockpitParts(points)
      for (const { from, to, width } of [saddle, bar, seatpost]) {
        for (const end of [from, to]) {
          expect(end.x - width / 2).toBeGreaterThanOrEqual(envelope.minX)
          expect(end.x + width / 2).toBeLessThanOrEqual(envelope.maxX)
          expect(end.y + width / 2).toBeLessThanOrEqual(envelope.maxY)
        }
      }
      for (const axle of [points.rearAxle, points.frontAxle]) {
        const radius = axle === points.rearAxle ? points.rearRadius : points.frontRadius
        expect(axle.x - radius).toBeGreaterThanOrEqual(envelope.minX - 1e-9)
        expect(axle.x + radius).toBeLessThanOrEqual(envelope.maxX + 1e-9)
        expect(axle.y + radius).toBeLessThanOrEqual(envelope.maxY + 1e-9)
      }
    }
    // The saddle is the bike's highest point, so the envelope is taller than the frame.
    expect(envelope.maxY).toBeGreaterThan(poseAt(0, 0).seatTubeTop.y + 200)
  })

  it('grows to take in a trace beyond the bike', () => {
    const points = poseAt(0, 0)
    const far = { x: bikeBounds(points).minX - 100, y: 50 }

    expect(envelopeBounds([points], [[far]])!.minX).toBe(far.x)
  })

  it('keeps the scale while the rear moves through its travel', () => {
    const canvas = { width: 1000, height: 600, dpr: 1 }
    const opts = { padding: 40 }
    const first = updateViewport(
      null,
      envelopeBounds(travelEnvelope(workingCopy).poses)!,
      canvas,
      'trail',
      opts,
    )

    // The envelope doesn't depend on the slider, so every position fits at the same scale.
    const after = updateViewport(
      first,
      envelopeBounds(travelEnvelope(workingCopy).poses)!,
      canvas,
      'trail',
      opts,
    )
    expect(after.viewport).toEqual(first.viewport)
    const box = screenBox(bikeBounds(poseAt(150, stroke)), first.viewport)
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(canvas.width)
  })
})

describe('fitViewport', () => {
  const bounds: Bounds = { minX: -500, maxX: 1500, minY: 0, maxY: 1000 }

  it('fits a wide box to the width, inside the padding, and centres it', () => {
    const viewport = fitViewport(bounds, { width: 1000, height: 800, dpr: 1 }, { padding: 50 })
    const box = screenBox(bounds, viewport)

    // 2000 mm wide into 900 px → 0.45 px/mm; 1000 mm tall → 450 px.
    expect(viewport.scale).toBeCloseTo(0.45)
    expect(box.left).toBeCloseTo(50)
    expect(box.right).toBeCloseTo(950)
    expect(box.top).toBeCloseTo(175)
    expect(box.bottom).toBeCloseTo(625)
  })

  it('fits a tall canvas to the height when that is the tighter side', () => {
    const viewport = fitViewport(bounds, { width: 1000, height: 300, dpr: 1 }, { padding: 25 })
    const box = screenBox(bounds, viewport)

    expect(viewport.scale).toBeCloseTo(0.25)
    expect(box.top).toBeCloseTo(25)
    expect(box.bottom).toBeCloseTo(275)
    expect(box.left).toBeCloseTo(250)
    expect(box.right).toBeCloseTo(750)
  })

  it('carries the device pixel ratio for the backing store, in CSS pixels', () => {
    const at1 = fitViewport(bounds, { width: 1000, height: 800, dpr: 1 }, { padding: 50 })
    const at2 = fitViewport(bounds, { width: 1000, height: 800, dpr: 2 }, { padding: 50 })

    expect(at2.dpr).toBe(2)
    expect(at2.cssWidth).toBe(1000)
    expect(at2.cssHeight).toBe(800)
    expect(at2.scale).toBeCloseTo(at1.scale)
  })
})

describe('toWorld', () => {
  const viewport = fitViewport(
    { minX: -700, maxX: 1300, minY: 0, maxY: 1100 },
    { width: 937, height: 611, dpr: 2 },
    { padding: 32 },
  )

  it('inverts toScreen exactly, both ways', () => {
    for (const p of [
      { x: 0, y: 0 },
      { x: -433.964, y: 30 },
      { x: 1234.5, y: 987.25 },
    ]) {
      const back = toWorld(viewport, toScreen(viewport, p))
      expect(back.x).toBeCloseTo(p.x, 9)
      expect(back.y).toBeCloseTo(p.y, 9)
    }
    const screenPoint = { x: 412.5, y: 233.25 }
    const round = toScreen(viewport, toWorld(viewport, screenPoint))
    expect(round.x).toBeCloseTo(screenPoint.x, 9)
    expect(round.y).toBeCloseTo(screenPoint.y, 9)
  })

  it('maps a worked example: y flips and scales about the offsets', () => {
    const vp = { cssWidth: 100, cssHeight: 100, dpr: 1, scale: 0.5, offsetX: 10, offsetY: 90 }

    expect(toWorld(vp, { x: 60, y: 40 })).toEqual({ x: 100, y: 100 })
  })
})

describe('hitTest', () => {
  const vp = { cssWidth: 1000, cssHeight: 1000, dpr: 1, scale: 1, offsetX: 0, offsetY: 1000 }
  // Screen positions: a at (100, 900), b at (110, 900), c at (400, 500).
  const handles = [
    { id: 'a', at: { x: 100, y: 100 } },
    { id: 'b', at: { x: 110, y: 100 } },
    { id: 'c', at: { x: 400, y: 500 } },
  ]

  it('finds the nearest handle within 8 px', () => {
    expect(hitTest(vp, handles, { x: 103, y: 900 })).toBe('a')
    expect(hitTest(vp, handles, { x: 107, y: 902 })).toBe('b')
    expect(hitTest(vp, handles, { x: 405, y: 506 })).toBe('c')
  })

  it('finds nothing beyond 8 px', () => {
    expect(hitTest(vp, handles, { x: 400, y: 508.1 })).toBeNull()
    expect(hitTest(vp, handles, { x: 406, y: 506 })).toBeNull()
    expect(hitTest(vp, [], { x: 100, y: 900 })).toBeNull()
  })

  it('measures in CSS px, whatever the scale', () => {
    const zoomedOut = { ...vp, scale: 0.25, offsetY: 250 }

    // 20 mm away is 5 px at this scale.
    expect(hitTest(zoomedOut, [handles[2]!], { x: 105, y: 125 })).toBe('c')
    expect(hitTest(zoomedOut, [handles[2]!], { x: 109, y: 125 })).toBeNull()
  })
})

describe('updateViewport (fixed-scale policy)', () => {
  const canvas = { width: 1000, height: 600, dpr: 1 }
  const opts = { padding: 40 }
  const base = pointsFor(GENERIC_TRAIL)

  function withReach(reach: number, chainstayLength = GENERIC_TRAIL.frame.chainstayLength) {
    return pointsFor({
      ...GENERIC_TRAIL,
      frame: { ...GENERIC_TRAIL.frame, reach, chainstayLength },
    })
  }

  it('fits on first use', () => {
    const state = updateViewport(null, bikeBounds(base), canvas, 'trail', opts)

    expect(state.viewport.scale).toBeCloseTo(fitViewport(bikeBounds(base), canvas, opts).scale)
  })

  it('keeps the scale for a small geometry change, so the bike looks bigger', () => {
    const first = updateViewport(null, bikeBounds(base), canvas, 'trail', opts)
    const next = updateViewport(first, bikeBounds(withReach(480)), canvas, 'trail', opts)

    expect(next.viewport.scale).toBe(first.viewport.scale)
  })

  it('refits when the change would overflow the canvas', () => {
    const first = updateViewport(null, bikeBounds(base), canvas, 'trail', opts)
    const huge = bikeBounds(withReach(600, 500))
    const next = updateViewport(first, huge, canvas, 'trail', opts)

    expect(next.viewport.scale).toBeLessThan(first.viewport.scale)
    const box = screenBox(huge, next.viewport)
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(canvas.width)
  })

  it('refits when the fit key changes', () => {
    const first = updateViewport(null, bikeBounds(base), canvas, 'trail', opts)
    const shorter = withReach(400)
    const next = updateViewport(first, bikeBounds(shorter), canvas, 'xc', opts)

    expect(next.viewport.scale).toBeGreaterThan(first.viewport.scale)
  })

  it('refits when the canvas is resized', () => {
    const first = updateViewport(null, bikeBounds(base), canvas, 'trail', opts)
    const bigger = { width: 2000, height: 1200, dpr: 1 }
    const next = updateViewport(first, bikeBounds(base), bigger, 'trail', opts)

    expect(next.viewport.scale).toBeCloseTo(first.viewport.scale * 2, 1)
  })
})
