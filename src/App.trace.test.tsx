import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createHash } from 'node:crypto'
import userEvent from '@testing-library/user-event'
import App from './App'
import { stubLibrary } from './test/library'
import { recordingContext } from './test/recordingContext'

const PHOTO_BYTES = 'not really a png'
/** The trail bike's rear axle from the BB, mm: (−√(435² − 30²), 30). */
const REAR_AXLE = { x: -433.9643, y: 30 }

let ctx: ReturnType<typeof recordingContext>

beforeEach(() => {
  stubLibrary()
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({ width: 2000, height: 1200, close() {} })),
  )
  ctx = recordingContext()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx.context as never)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type User = ReturnType<typeof userEvent.setup>

async function renderApp() {
  const user = userEvent.setup()
  render(<App />)
  await screen.findByRole('slider', { name: 'Stack' })
  return user
}

async function enterTraceMode() {
  const user = await renderApp()
  await user.click(screen.getByRole('button', { name: 'Trace a bike' }))
  return user
}

async function loadPhoto(user: User) {
  const file = new File([PHOTO_BYTES], 'v10.png', { type: 'image/png' })
  await user.upload(screen.getByLabelText('Photo file'), file)
  await screen.findByText('2000 × 1200 px')
}

function photoCanvas() {
  return screen.getByRole('img', { name: 'Photo being traced' })
}

/**
 * Clicks the photo canvas at a screen position, in CSS px from its corner.
 * With no measured size (no ResizeObserver here) the view starts at 1:1.
 */
function clickPhoto(x: number, y: number) {
  const canvas = photoCanvas()
  fireEvent.pointerDown(canvas, { button: 0, clientX: x, clientY: y, pointerId: 1 })
  fireEvent.pointerUp(canvas, { button: 0, clientX: x, clientY: y, pointerId: 1 })
}

function panel(name: RegExp) {
  return screen.getByRole('region', { name })
}

/** BB at (1000, 600) px and the rear axle at 2 mm/px, level. */
async function calibrateAtTwoMmPerPixel(user: User) {
  const calibration = panel(/^calibration$/i)
  await user.click(within(calibration).getByRole('button', { name: 'Place bb' }))
  clickPhoto(1000, 600)
  await user.click(within(calibration).getByRole('button', { name: 'Place rearAxle' }))
  clickPhoto(1000 + REAR_AXLE.x / 2, 600 - REAR_AXLE.y / 2)
}

async function addPoint(user: User, name: string, x: number, y: number) {
  const points = panel(/^points$/i)
  await user.type(within(points).getByRole('textbox', { name: 'New point' }), name)
  await user.click(within(points).getByRole('button', { name: 'Place new point' }))
  clickPhoto(x, y)
}

function pointField(name: string) {
  return within(panel(/^points$/i)).getByRole('spinbutton', { name })
}

describe('Trace mode', () => {
  it('leaves the bike view as it was', async () => {
    const user = await renderApp()
    const reach = screen.getByRole('spinbutton', { name: 'Reach' })
    await user.clear(reach)
    await user.type(reach, '480{Enter}')

    await user.click(screen.getByRole('button', { name: 'Trace a bike' }))
    expect(screen.getByRole('heading', { name: 'Trace a bike' })).toBeInTheDocument()
    expect(screen.queryByRole('slider', { name: 'Stack' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Back to bike' }))
    expect(screen.getByRole('spinbutton', { name: 'Reach' })).toHaveValue(480)
    expect(screen.getByText('Modified')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Trace a bike' })).not.toBeInTheDocument()
  })

  it('keeps the trace when leaving and coming back', async () => {
    const user = await enterTraceMode()
    await loadPhoto(user)

    await user.click(screen.getByRole('button', { name: 'Back to bike' }))
    await user.click(screen.getByRole('button', { name: 'Trace a bike' }))
    expect(screen.getByText('2000 × 1200 px')).toBeInTheDocument()
  })

  it('loads a photo in the browser and identifies it', async () => {
    const user = await enterTraceMode()
    await loadPhoto(user)

    const photo = panel(/^photo$/i)
    expect(within(photo).getByText('v10.png')).toBeInTheDocument()
    const sha = createHash('sha256').update(PHOTO_BYTES).digest('hex')
    expect(within(photo).getByText(sha)).toBeInTheDocument()
    const url = within(photo).getByRole('textbox', { name: 'Source URL' })
    await user.type(url, 'https://example.com/v10')
    expect(url).toHaveValue('https://example.com/v10')
  })

  it('calibrates from clicked landmarks and known dimensions, showing residuals', async () => {
    const user = await enterTraceMode()
    await loadPhoto(user)
    const calibration = panel(/^calibration$/i)

    // Zoomed ×1.5 about the canvas corner, the BB's (1000, 600) px is at (1500, 900).
    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
    await user.click(within(calibration).getByRole('button', { name: 'Place bb' }))
    clickPhoto(1500, 900)
    await user.click(screen.getByRole('button', { name: 'Zoom out' }))
    await user.click(within(calibration).getByRole('button', { name: 'Place rearAxle' }))
    clickPhoto(1000 + REAR_AXLE.x / 2, 600 - REAR_AXLE.y / 2)

    expect(within(calibration).getByText('2.000 mm/px')).toBeInTheDocument()
    expect(within(calibration).getByText('RMS 0.0 mm')).toBeInTheDocument()

    // A chainstay of 440 against 435 clicked: scale (2S + 217.5·440) / 3S with
    // S = 2·108.75², leaving 1.7 mm on each landmark and on the chainstay.
    await user.type(
      within(calibration).getByRole('spinbutton', { name: 'Chainstay' }),
      '440{Enter}',
    )
    expect(within(calibration).getByText('2.015 mm/px')).toBeInTheDocument()
    expect(within(calibration).getByText('RMS 1.7 mm')).toBeInTheDocument()
    expect(within(calibration).getByRole('row', { name: /^bb/ })).toHaveTextContent('1.7 mm')
    expect(within(calibration).getByRole('row', { name: /^Chainstay/ })).toHaveTextContent(
      '−1.7 mm',
    )
  })

  it('asks for more landmarks until the photo can be calibrated', async () => {
    const user = await enterTraceMode()
    await loadPhoto(user)
    const calibration = panel(/^calibration$/i)
    await user.click(within(calibration).getByRole('button', { name: 'Place bb' }))
    clickPhoto(1000, 600)

    expect(within(calibration).getByText(/at least 2 landmarks/)).toBeInTheDocument()
  })

  it('places points, takes typed overrides and fits distance constraints', async () => {
    const user = await enterTraceMode()
    await loadPhoto(user)
    await calibrateAtTwoMmPerPixel(user)

    // At 2 mm/px with the BB at (1000, 600) px, (1025, 450) px is (50, 300) mm.
    await addPoint(user, 'mainPivot', 1025, 450)
    expect(pointField('mainPivot X')).toHaveValue(50)
    expect(pointField('mainPivot Y')).toHaveValue(300)
    const points = panel(/^points$/i)
    expect(within(points).getByRole('combobox', { name: 'mainPivot source' })).toHaveValue('photo')
    expect(pointField('mainPivot uncertainty')).toHaveValue(5)

    // A typed X wins over the click.
    await user.clear(pointField('mainPivot X'))
    await user.type(pointField('mainPivot X'), '60{Enter}')
    expect(pointField('mainPivot X')).toHaveValue(60)
    expect(pointField('mainPivot Y')).toHaveValue(300)
    expect(within(points).getByRole('combobox', { name: 'mainPivot source' })).toHaveValue('typed')

    await addPoint(user, 'rockerPivot', 1100, 450)
    expect(pointField('rockerPivot X')).toHaveValue(200)

    // 140 mm apart against 114 ± 1 mm: the free point (± 5 mm) closes 25/26 of
    // the 26 mm gap, leaving +1.0 mm.
    const constraints = panel(/^constraints$/i)
    await user.selectOptions(
      within(constraints).getByRole('combobox', { name: 'From' }),
      'mainPivot',
    )
    await user.selectOptions(
      within(constraints).getByRole('combobox', { name: 'To' }),
      'rockerPivot',
    )
    await user.type(within(constraints).getByRole('spinbutton', { name: 'Length' }), '114')
    await user.click(within(constraints).getByRole('button', { name: 'Add constraint' }))

    const row = within(constraints).getByRole('row', { name: /mainPivot.*rockerPivot/ })
    expect(row).toHaveTextContent('+1.0 mm')
    expect(pointField('rockerPivot X')).toHaveValue(175)
    expect(pointField('mainPivot X')).toHaveValue(60)

    await user.click(within(row).getByRole('button', { name: /remove/i }))
    expect(within(constraints).queryByRole('row', { name: /mainPivot/ })).not.toBeInTheDocument()
    expect(pointField('rockerPivot X')).toHaveValue(200)
  })

  it('drags a placed point to adjust it', async () => {
    const user = await enterTraceMode()
    await loadPhoto(user)
    await calibrateAtTwoMmPerPixel(user)
    await addPoint(user, 'mainPivot', 1025, 450)

    const canvas = photoCanvas()
    fireEvent.pointerDown(canvas, { button: 0, clientX: 1026, clientY: 451, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 1051, clientY: 451, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 1051, clientY: 451, pointerId: 1 })

    // Moved 25 px right, holding the 1 px grab offset: 50 mm further forward.
    expect(pointField('mainPivot X')).toHaveValue(100)
    expect(pointField('mainPivot Y')).toHaveValue(300)
  })

  it('draws the photo, and each placed point where it was clicked', async () => {
    let resize: (width: number, height: number) => void = () => {}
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
    const user = await enterTraceMode()
    await loadPhoto(user)
    act(() => resize(1000, 600))
    expect(ctx.calls.some((c) => c.name === 'drawImage')).toBe(true)

    await addPoint(user, 'mainPivot', 400, 250)
    const marker = [...ctx.calls].reverse().find((c) => c.name === 'arc' && c.args[2] === 6)
    expect(marker?.args.slice(0, 2)).toEqual([400, 250])
  })
})
