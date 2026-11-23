import { act, render, screen } from '@testing-library/react'
import { GENERIC_TRAIL } from '../test/genericTrail'
import { solve, type BikePoints, type Geometry } from '../geometry/solve'
import { recordingContext } from '../test/recordingContext'
import BikeCanvas from './BikeCanvas'

function pointsFor(geometry: Geometry): BikePoints {
  const result = solve(geometry)
  if (!result.ok) throw new Error(result.error.message)
  return result.points
}

let resize: (width: number, height: number) => void
let ctx: ReturnType<typeof recordingContext>

beforeEach(() => {
  ctx = recordingContext()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: ResizeObserverCallback) {
        resize = (width, height) =>
          this.callback(
            [{ contentRect: { width, height } } as ResizeObserverEntry],
            this as unknown as ResizeObserver,
          )
      }
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('devicePixelRatio', 2)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx.context as never)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function strokes() {
  return ctx.calls.filter((c) => c.name === 'stroke').length
}

describe('BikeCanvas', () => {
  it('sizes the backing store by devicePixelRatio and draws the bike', () => {
    render(<BikeCanvas points={pointsFor(GENERIC_TRAIL)} />)
    act(() => resize(800, 500))

    const canvas = screen.getByRole('img', { name: /bike/i }) as HTMLCanvasElement
    expect(canvas.width).toBe(1600)
    expect(canvas.height).toBe(1000)
    expect(ctx.calls).toContainEqual({ name: 'setTransform', args: [2, 0, 0, 2, 0, 0] })
    // Each wheel's tyre band and rim ring.
    expect(ctx.strokedArcs()).toHaveLength(4)
  })

  it('redraws when given new points or resized', () => {
    const { rerender } = render(<BikeCanvas points={pointsFor(GENERIC_TRAIL)} />)
    act(() => resize(800, 500))
    const afterFirst = strokes()

    rerender(
      <BikeCanvas
        points={pointsFor({ ...GENERIC_TRAIL, frame: { ...GENERIC_TRAIL.frame, reach: 490 } })}
      />,
    )
    const afterEdit = strokes()
    expect(afterEdit).toBeGreaterThan(afterFirst)

    act(() => resize(600, 400))
    expect(strokes()).toBeGreaterThan(afterEdit)
    const canvas = screen.getByRole('img', { name: /bike/i }) as HTMLCanvasElement
    expect(canvas.width).toBe(1200)
  })

  it('does not draw before it has a size', () => {
    render(<BikeCanvas points={pointsFor(GENERIC_TRAIL)} />)

    expect(strokes()).toBe(0)
  })
})
