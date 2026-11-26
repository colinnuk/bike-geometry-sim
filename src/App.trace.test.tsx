import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createHash } from 'node:crypto'
import userEvent from '@testing-library/user-event'
import App from './App'
import { parseBikeFile } from './library/bikeSchema'
import { PASTED_TABLE } from './test/geometryTable'
import { LIBRARY, stubLibrary } from './test/library'
import { recordingContext } from './test/recordingContext'
import { memoryDraftStore, type DraftStore } from './tracing/drafts'
import type { Point } from './geometry/solve'
import { indexedDbDraftStore } from './tracing/indexedDbDrafts'
import { parseTraceProject, type TraceProject } from './tracing/traceSchema'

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

async function renderApp(drafts: DraftStore = memoryDraftStore()) {
  const user = userEvent.setup()
  render(<App drafts={drafts} />)
  await screen.findByRole('slider', { name: 'Stack' })
  return user
}

/** Enters Trace mode once it has opened the latest draft or a new trace. */
async function openTrace(user: User) {
  await user.click(screen.getByRole('button', { name: 'Trace a bike' }))
  await screen.findByRole('region', { name: /^calibration$/i })
}

async function enterTraceMode(drafts?: DraftStore) {
  const user = await renderApp(drafts)
  await openTrace(user)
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

/** Agrees to replace the trace, if asked because it has work in it. */
async function replaceIfAsked(user: User) {
  const dialog = screen.queryByRole('dialog', { name: 'Replace the trace?' })
  if (dialog) await user.click(within(dialog).getByRole('button', { name: 'Replace' }))
}

async function pickTemplate(user: User, id: string) {
  const topology = panel(/^topology$/i)
  await user.selectOptions(within(topology).getByRole('combobox', { name: 'Template' }), [id])
  await user.click(within(topology).getByRole('button', { name: 'Use template' }))
  await replaceIfAsked(user)
}

/** A template point's entry in the Points panel. */
function pointEntry(name: string) {
  const entry = within(panel(/^points$/i))
    .getAllByRole('group')
    .find((g) => g.querySelector('legend')?.firstChild?.textContent === name)
  if (!entry) throw new Error(`No point ${name}`)
  return entry
}

/** Where a point's label was last drawn, as the screen position of its marker. */
function drawnAt(name: string) {
  const label = [...ctx.calls].reverse().find((c) => c.name === 'fillText' && c.args[0] === name)
  if (!label) throw new Error(`${name} isn't drawn`)
  return { x: (label.args[1] as number) - 9, y: (label.args[2] as number) + 7 }
}

/** Presses on the canvas at `from`, moves through `path` and lets go at the last position. */
function dragOnPhoto(from: Point, ...path: Point[]) {
  const canvas = photoCanvas()
  fireEvent.pointerDown(canvas, { button: 0, clientX: from.x, clientY: from.y, pointerId: 1 })
  for (const at of path)
    fireEvent.pointerMove(canvas, { clientX: at.x, clientY: at.y, pointerId: 1 })
  const end = path.at(-1) ?? from
  fireEvent.pointerUp(canvas, { clientX: end.x, clientY: end.y, pointerId: 1 })
}

/**
 * Sizes the canvas so it draws, then drags every ghost onto the spot it shows
 * at, placing each template point where the template puts it.
 */
function placeGhosts(resize: (width: number, height: number) => void) {
  act(() => resize(1032, 632))
  const unplaced = () =>
    within(panel(/^points$/i))
      .queryAllByRole('group')
      .filter((g) => /unplaced/.test(g.querySelector('legend')?.textContent ?? ''))
  for (let group = unplaced()[0]; group; group = unplaced()[0]) {
    const name = group
      .querySelector('legend')!
      .textContent!.replace(/unplaced.*/, '')
      .trim()
    const at = drawnAt(name)
    dragOnPhoto(at, at)
    if (pointEntry(name).textContent?.includes('unplaced')) throw new Error(`${name} not placed`)
  }
}

/** Every file the page saves, in order: the object URL's blob and the link's filename. */
function captureDownloads() {
  const blobs = new Map<string, Blob>()
  const saved: { filename: string; blob: Blob }[] = []
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL(blob: Blob) {
        const url = `blob:test/${blobs.size}`
        blobs.set(url, blob)
        return url
      }
      static revokeObjectURL() {}
    },
  )
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({ filename: this.download, blob: blobs.get(this.getAttribute('href') ?? '')! })
  })
  return saved
}

/** Lets a test give the photo canvas a size, which it needs before it draws. */
function stubResize() {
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
  return (width: number, height: number) => resize(width, height)
}

// These drive the whole app through many typed fields; several take 4–5 s, near the 5 s default.
describe('Trace mode', { timeout: 20_000 }, () => {
  it('leaves the bike view as it was', async () => {
    const user = await renderApp()
    const reach = screen.getByRole('spinbutton', { name: 'Reach' })
    await user.clear(reach)
    await user.type(reach, '480{Enter}')

    await openTrace(user)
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

  it('takes the wheelbase from Geometry only, showing it in Calibration with its residual', async () => {
    const user = await enterTraceMode()
    await loadPhoto(user)
    await calibrateAtTwoMmPerPixel(user)
    const calibration = panel(/^calibration$/i)
    await user.click(within(calibration).getByRole('button', { name: 'Place frontAxle' }))
    clickPhoto(1000 + 800 / 2, 600 - 30 / 2)
    const row = () => within(calibration).getByRole('row', { name: /^Wheelbase/ })
    expect(row()).toHaveTextContent('not set')
    expect(row()).not.toHaveTextContent(/[+−]\d+\.\d mm/)

    const editable = screen.getAllByRole('spinbutton', { name: /wheelbase/i })
    const published = within(panel(/^geometry$/i)).getByRole('spinbutton', {
      name: 'Published wheelbase',
    })
    expect(editable).toEqual([published])
    await user.type(published, '1237{Enter}')
    expect(row()).toHaveTextContent('1237.0 mm')
    expect(row()).toHaveTextContent(/[+−]\d+\.\d mm/)
    expect(row()).toHaveTextContent('edit in Geometry → Published wheelbase')

    await user.clear(published)
    await user.keyboard('{Enter}')
    expect(row()).not.toHaveTextContent(/[+−]\d+\.\d mm/)
    expect(row()).toHaveTextContent('not set')
  })

  it('estimates each tyre outer diameter until one is typed, without saving the estimate', async () => {
    const downloads = captureDownloads()
    const user = await enterTraceMode()
    const calibration = panel(/^calibration$/i)
    const front = () =>
      within(calibration).getByRole('spinbutton', { name: 'Front tyre outer diameter' })
    const frontRow = () => within(calibration).getByRole('row', { name: /^Front tyre/ })
    expect(
      within(calibration).getAllByText(/ground to the top of the tyre, not the rim size/i),
    ).not.toHaveLength(0)

    // 29" (622 mm bead seat) and a 61 mm tyre: 622 + 2 × 61.
    expect(front()).toHaveValue(744)
    expect(frontRow()).toHaveTextContent('estimate')
    expect(
      within(calibration).getByRole('spinbutton', { name: 'Rear tyre outer diameter' }),
    ).toBeInTheDocument()

    const width = within(panel(/^geometry$/i)).getByRole('spinbutton', { name: 'Front tyre width' })
    await user.clear(width)
    await user.type(width, '64{Enter}')
    expect(front()).toHaveValue(750)

    await user.clear(front())
    await user.type(front(), '760{Enter}')
    expect(front()).toHaveValue(760)
    expect(frontRow()).not.toHaveTextContent('estimate')

    await user.clear(front())
    await user.keyboard('{Enter}')
    expect(front()).toHaveValue(750)
    expect(frontRow()).toHaveTextContent('estimate')

    await user.click(
      within(panel(/^export and import$/i)).getByRole('button', { name: 'Export tracing project' }),
    )
    const saved = JSON.parse(await downloads[0]!.blob.text())
    expect(saved.traceVersion).toBe(2)
    expect(saved.calibration.dimensions).toEqual({})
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

  it('pans the photo dragged while placing, placing only on a click', async () => {
    const user = await enterTraceMode()
    await loadPhoto(user)
    await calibrateAtTwoMmPerPixel(user)
    const points = panel(/^points$/i)
    await user.type(within(points).getByRole('textbox', { name: 'New point' }), 'mainPivot')
    await user.click(within(points).getByRole('button', { name: 'Place new point' }))

    const canvas = photoCanvas()
    fireEvent.pointerDown(canvas, { button: 0, clientX: 800, clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 850, clientY: 300, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 850, clientY: 300, pointerId: 1 })
    expect(within(points).queryByRole('spinbutton', { name: 'mainPivot X' })).toBeNull()
    expect(screen.getByText(/Click the photo to place mainPivot/)).toBeInTheDocument()

    // The photo moved 50 px right under the pointer, so the same click lands 50 px further left.
    clickPhoto(1075, 450)
    expect(pointField('mainPivot X')).toHaveValue(50)
    expect(pointField('mainPivot Y')).toHaveValue(300)
  })

  it('starts a linkage from a template and shows its live leverage curve with nothing placed', async () => {
    const user = await enterTraceMode()
    expect(screen.queryByRole('figure', { name: 'Leverage ratio' })).not.toBeInTheDocument()

    const topology = panel(/^topology$/i)
    await user.selectOptions(within(topology).getByRole('combobox', { name: 'Template' }), [
      'single-pivot',
    ])
    await user.click(within(topology).getByRole('button', { name: 'Use template' }))

    expect(screen.getByRole('figure', { name: 'Leverage ratio' })).toBeInTheDocument()
    expect(within(topology).getByText('Mobility 1 (3 × 3 moving − 2 × 4 pivots)')).toBeVisible()
    // The template's points are listed to place, at the template's positions moved onto the
    // trail bike's rear axle: (−438, 42) to (−434.0, 30), so mainPivot (−1.6, 82.1) → (2.4, 70.1).
    expect(pointEntry('mainPivot')).toHaveTextContent('unplaced')
    expect(pointField('mainPivot X')).toHaveValue(2.4)
    expect(pointField('mainPivot Y')).toHaveValue(70.1)
  })

  it('describes each template point beside a diagram of the linkage highlighting it', async () => {
    const user = await enterTraceMode()
    await addPoint(user, 'myPivot', 100, 100)
    expect(within(pointEntry('myPivot')).queryByRole('img')).not.toBeInTheDocument()
    expect(within(pointEntry('myPivot')).queryByRole('note')).not.toBeInTheDocument()

    await pickTemplate(user, 'single-pivot')
    const entry = within(pointEntry('mainPivot'))
    expect(entry.getByRole('note')).toHaveTextContent(/swingarm to front triangle/i)
    const diagram = entry.getByRole('img', {
      name: 'mainPivot in the Single pivot (flex stay) linkage',
    })
    expect(
      diagram.querySelector('circle[data-highlighted="true"]')?.getAttribute('data-point'),
    ).toBe('mainPivot')
    expect(
      within(pointEntry('rearAxle')).getByRole('img', { name: /^rearAxle in the/ }),
    ).toBeInTheDocument()
  })

  describe('Next step bar', () => {
    const bar = () => within(screen.getByRole('region', { name: 'Next step' }))
    const armedFor = (name: string) =>
      screen.queryByText(new RegExp(`Click the photo to place ${name}\\.`))

    it('shows the current step and arms the canvas for it, moving on as each is placed', async () => {
      const user = await enterTraceMode()
      expect(bar().getByText('Load a side-on photo of the bike.')).toBeInTheDocument()

      await loadPhoto(user)
      expect(bar().getByText('Click the centre of the rear axle.')).toBeInTheDocument()
      await user.click(bar().getByRole('button', { name: 'Place rearAxle' }))
      expect(armedFor('rearAxle')).toBeInTheDocument()

      clickPhoto(500, 600)
      const calibration = panel(/^calibration$/i)
      expect(
        within(calibration).getByRole('button', { name: 'Clear rearAxle' }),
      ).toBeInTheDocument()
      expect(bar().getByText('Click the centre of the front axle.')).toBeInTheDocument()
      expect(armedFor('frontAxle')).toBeInTheDocument()

      clickPhoto(1500, 600)
      expect(
        within(calibration).getByRole('button', { name: 'Clear frontAxle' }),
      ).toBeInTheDocument()
      expect(bar().getByText('Click the centre of the bottom bracket.')).toBeInTheDocument()
    })

    it('skips and goes back, and follows what is placed through the panels', async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)

      // The panels work as before, and the bar follows them.
      const calibration = panel(/^calibration$/i)
      await user.click(within(calibration).getByRole('button', { name: 'Place rearAxle' }))
      clickPhoto(500, 600)
      expect(bar().getByText('Click the centre of the front axle.')).toBeInTheDocument()
      expect(armedFor('frontAxle')).not.toBeInTheDocument()

      await user.click(bar().getByRole('button', { name: 'Skip' }))
      expect(bar().getByText('Click the centre of the bottom bracket.')).toBeInTheDocument()
      expect(armedFor('bb')).toBeInTheDocument()
      await user.click(bar().getByRole('button', { name: 'Back' }))
      expect(bar().getByText('Click the centre of the front axle.')).toBeInTheDocument()
      expect(armedFor('frontAxle')).toBeInTheDocument()
      // Steps already done can be gone back to.
      await user.click(bar().getByRole('button', { name: 'Back' }))
      expect(bar().getByText('Click the centre of the rear axle.')).toBeInTheDocument()
      expect(armedFor('rearAxle')).toBeInTheDocument()
      await user.click(bar().getByRole('button', { name: 'Back' }))
      expect(bar().getByText('Load a side-on photo of the bike.')).toBeInTheDocument()
      expect(bar().getByRole('button', { name: 'Back' })).toBeDisabled()
      await user.click(bar().getByRole('button', { name: 'Skip' }))
      expect(bar().getByText('Click the centre of the rear axle.')).toBeInTheDocument()
      await user.click(bar().getByRole('button', { name: 'Skip' }))
      expect(bar().getByText('Click the centre of the front axle.')).toBeInTheDocument()
    })

    it('offers the template, then shows each template point with its description and diagram', async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      for (let i = 0; i < 8; i++) await user.click(bar().getByRole('button', { name: 'Skip' }))
      expect(
        bar().getByText('Click where the rear tyre meets the ground, below the axle.'),
      ).toBeInTheDocument()
      expect(bar().getByText('optional')).toBeInTheDocument()
      await user.click(bar().getByRole('button', { name: 'Skip' }))

      expect(bar().getByText('Pick the template closest to its linkage.')).toBeInTheDocument()
      await user.selectOptions(bar().getByRole('combobox', { name: 'Template' }), ['horst-4-bar'])
      await user.click(bar().getByRole('button', { name: 'Use template' }))
      await replaceIfAsked(user)

      expect(bar().getByText('Place mainPivot.')).toBeInTheDocument()
      expect(armedFor('mainPivot')).toBeInTheDocument()
      expect(bar().getByRole('note')).toHaveTextContent(
        'chainstay to front triangle, just above and behind the BB',
      )
      const diagram = bar().getByRole('img', { name: 'mainPivot in the Horst 4-bar linkage' })
      expect(
        diagram.querySelector('circle[data-highlighted="true"]')?.getAttribute('data-point'),
      ).toBe('mainPivot')

      // A typed point counts as placed.
      await user.type(pointField('mainPivot X'), '-50{Enter}')
      expect(bar().getByText('Place horstPivot.')).toBeInTheDocument()
    })
  })

  describe('ghost template points', () => {
    /** The single-pivot template picked on a photo calibrated at 2 mm/px, drawn at half size. */
    async function ghostsOnPhoto() {
      const resize = stubResize()
      const user = await enterTraceMode()
      await loadPhoto(user)
      await pickTemplate(user, 'single-pivot')
      await calibrateAtTwoMmPerPixel(user)
      // A 1032 × 632 canvas fits the photo at 0.5×, 16 px in.
      act(() => resize(1032, 632))
      return user
    }
    // mainPivot at (2.4357, 70.1) mm is (1001.218, 564.95) px, on screen at half that plus 16.
    const MAIN_PIVOT = { x: 516.609, y: 298.475 }
    const GHOST = '#94a3b8'

    it('picks a template before the photo is calibrated, adding no points', async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      await pickTemplate(user, 'single-pivot')
      expect(within(panel(/^topology$/i)).getByText(/^Mobility 1/)).toBeInTheDocument()
      expect(pointEntry('mainPivot')).toHaveTextContent('unplaced')
      expect(pointField('mainPivot X')).toHaveValue(null)
    })

    it('draws each unplaced point as a hollow ghost on the traced rear axle', async () => {
      await ghostsOnPhoto()
      const ghosts = ctx.strokedPaths().filter((p) => p.style === GHOST)
      const arc = ghosts
        .flatMap((p) => p.arcs)
        .find((a) => Math.hypot(a.x - MAIN_PIVOT.x, a.y - MAIN_PIVOT.y) < 0.01)
      expect(arc).toBeDefined()
      expect(ctx.filledArcs().some((a) => a.x === arc!.x && a.y === arc!.y)).toBe(false)
      expect(screen.getByRole('figure', { name: 'Leverage ratio' })).toBeInTheDocument()
    })

    it('arms a ghost clicked, and places one dragged', async () => {
      await ghostsOnPhoto()
      dragOnPhoto(MAIN_PIVOT)
      expect(
        within(panel(/^points$/i)).getByRole('button', { name: 'Place mainPivot' }),
      ).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText(/Click the photo to place mainPivot/)).toBeInTheDocument()

      // 10 screen px right is 20 px on the photo: 40 mm forward.
      dragOnPhoto(
        MAIN_PIVOT,
        { x: MAIN_PIVOT.x + 5, y: MAIN_PIVOT.y },
        {
          x: MAIN_PIVOT.x + 10,
          y: MAIN_PIVOT.y,
        },
      )
      expect(pointEntry('mainPivot')).not.toHaveTextContent('unplaced')
      expect(pointEntry('mainPivot')).toHaveTextContent('placed')
      expect(pointField('mainPivot X')).toHaveValue(42.4)
      expect(pointField('mainPivot Y')).toHaveValue(70.1)
      expect(pointEntry('shockFrameEye')).toHaveTextContent('unplaced')
    })

    it('blocks the bike file until every template point is placed, offering "Place next"', async () => {
      const downloads = captureDownloads()
      const user = await enterTraceMode()
      await pickTemplate(user, 'single-pivot')
      const file = panel(/^export and import$/i)
      await user.click(within(file).getByRole('button', { name: 'Export bike file' }))

      expect(downloads).toHaveLength(0)
      expect(within(file).getByRole('alert')).toHaveTextContent(
        /mainPivot, shockFrameEye, flexPivot/,
      )
      await user.click(within(file).getByRole('button', { name: 'Place next' }))
      expect(
        within(panel(/^points$/i)).getByRole('button', { name: 'Place mainPivot' }),
      ).toHaveAttribute('aria-pressed', 'true')

      // Drafts and the tracing project still save.
      await user.click(within(file).getByRole('button', { name: 'Export tracing project' }))
      expect(downloads.map((d) => d.filename)).toEqual(['M.trace.json'])
    })
  })

  it('shows an assembly error when the linkage is broken', async () => {
    const user = await enterTraceMode()
    const topology = panel(/^topology$/i)
    await user.selectOptions(within(topology).getByRole('combobox', { name: 'Template' }), [
      'single-pivot',
    ])
    await user.click(within(topology).getByRole('button', { name: 'Use template' }))
    expect(within(topology).queryByText(/does not assemble/)).not.toBeInTheDocument()

    // A shock far longer than its eyes are apart can't be fitted between them.
    const eyeToEye = within(topology).getByRole('spinbutton', { name: 'Eye to eye' })
    await user.clear(eyeToEye)
    await user.type(eyeToEye, '600{Enter}')

    const problems = within(topology).getByRole('alert', { name: 'Linkage problems' })
    expect(problems).toHaveTextContent(/does not assemble at stroke 0 mm/)
    expect(screen.queryByRole('figure', { name: 'Leverage ratio' })).not.toBeInTheDocument()

    // A moving body with no pivot to the rest is the wrong mobility.
    await user.type(within(topology).getByRole('textbox', { name: 'New body' }), 'loose')
    await user.click(within(topology).getByRole('button', { name: 'Add body' }))
    expect(within(topology).getByText(/Mobility 4/)).toHaveTextContent('expected 1')
  })

  it('exports a bike file that the library accepts, with the exporter’s warnings', async () => {
    const downloads = captureDownloads()
    const resize = stubResize()
    const user = await enterTraceMode()
    await pickTemplate(user, 'single-pivot')
    placeGhosts(resize)
    // A rear axle moved off the trail bike's (435, 30) derives the frame numbers, with a warning.
    await user.clear(pointField('rearAxle Y'))
    await user.type(pointField('rearAxle Y'), '42{Enter}')

    const file = panel(/^export and import$/i)
    await user.click(within(file).getByRole('button', { name: 'Export bike file' }))

    expect(downloads).toHaveLength(1)
    expect(downloads[0]!.filename).toBe('M.json')
    const parsed = parseBikeFile(JSON.parse(await downloads[0]!.blob.text()))
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    const [configuration] = parsed.bike.configurations
    // The template's mainPivot (−1.6, 82.1), moved with its axle (−438, 42) onto (−434.0, 30).
    const mainPivot = configuration!.suspension!.points.mainPivot!
    expect(mainPivot.x).toBeCloseTo(2.436, 2)
    expect(mainPivot.y).toBeCloseTo(70.1, 2)
    expect(configuration?.frame).toMatchObject({ bbDrop: 42 })
    expect(within(file).getByRole('list', { name: 'Export warnings' })).toHaveTextContent(
      /bbDrop 30 → 42/,
    )
  })

  it('exports the published geometry and bike details entered in the form', async () => {
    const downloads = captureDownloads()
    const resize = stubResize()
    const user = await enterTraceMode()
    await pickTemplate(user, 'single-pivot')

    const geometry = panel(/^geometry$/i)
    const set = async (name: string, value: string) => {
      const field = within(geometry).getByRole('spinbutton', { name })
      await user.clear(field)
      await user.type(field, `${value}{Enter}`)
    }
    await set('Chainstay', '440')
    await set('BB drop', '42')
    await set('Fork travel', '200')
    await set('Chainring', '34')
    const cogs = within(geometry).getByRole('textbox', { name: 'Cogs' })
    await user.clear(cogs)
    await user.type(cogs, '11, 13, 15, 17, 19, 22, 25{Enter}')
    await user.selectOptions(within(geometry).getByRole('combobox', { name: 'Rear rim' }), ['27.5'])
    const brand = within(geometry).getByRole('textbox', { name: 'Brand' })
    await user.clear(brand)
    await user.type(brand, 'Santa Cruz')
    const size = within(geometry).getByRole('textbox', { name: 'Size' })
    await user.clear(size)
    await user.type(size, 'XL')
    placeGhosts(resize)

    const file = panel(/^export and import$/i)
    await user.click(within(file).getByRole('button', { name: 'Export bike file' }))
    expect(downloads[0]!.filename).toBe('XL.json')
    const bike = JSON.parse(await downloads[0]!.blob.text())
    expect(bike).toMatchObject({ brand: 'Santa Cruz', size: 'XL' })
    const [configuration] = bike.configurations
    expect(configuration.frame).toMatchObject({ chainstayLength: 440, bbDrop: 42 })
    expect(configuration.fork.travel).toBe(200)
    expect(configuration.wheels.rear.rim).toBe('27.5')
    expect(configuration.suspension.drivetrain).toEqual({
      chainring: 34,
      cogs: [11, 13, 15, 17, 19, 22, 25],
    })
    expect(within(file).queryByRole('list', { name: 'Export warnings' })).not.toBeInTheDocument()
  })

  it('reports why a bike file cannot be exported', async () => {
    const downloads = captureDownloads()
    const resize = stubResize()
    const user = await enterTraceMode()
    await pickTemplate(user, 'single-pivot')
    placeGhosts(resize)
    const topology = panel(/^topology$/i)
    await user.click(within(topology).getByRole('checkbox', { name: 'swingarm has mainPivot' }))
    await user.click(within(topology).getByRole('checkbox', { name: 'swingarm has rearAxle' }))

    const file = panel(/^export and import$/i)
    await user.click(within(file).getByRole('button', { name: 'Export bike file' }))
    expect(downloads).toHaveLength(0)
    expect(within(file).getByRole('alert')).toHaveTextContent(/at least 2 points/)
  })

  describe('send to main view', () => {
    function picker(name: string) {
      return within(screen.getByRole('group', { name: 'Library bike' })).getByRole('combobox', {
        name,
      })
    }
    function optionLabels(select: HTMLElement) {
      return within(select)
        .getAllByRole('option')
        .map((o) => o.textContent)
    }
    async function setTraceField(user: User, name: string, value: string) {
      const field = within(panel(/^geometry$/i)).getByRole(
        name === 'Size' ? 'textbox' : 'spinbutton',
        { name },
      )
      await user.clear(field)
      await user.type(field, name === 'Size' ? value : `${value}{Enter}`)
    }
    async function send(user: User) {
      await user.click(
        within(panel(/^export and import$/i)).getByRole('button', { name: 'Send to main view' }),
      )
    }

    it('switches to the main view with the sent bike selected under Loaded bikes', async () => {
      const resize = stubResize()
      const user = await enterTraceMode()
      await pickTemplate(user, 'single-pivot')
      placeGhosts(resize)
      await setTraceField(user, 'Reach', '490')

      await send(user)

      expect(screen.queryByRole('heading', { name: 'Trace a bike' })).not.toBeInTheDocument()
      expect(screen.getByRole('spinbutton', { name: 'Reach' })).toHaveValue(490)
      expect(screen.getByRole('option', { name: 'Loaded bikes', selected: true })).toBeVisible()
      expect(optionLabels(picker('Size'))).toEqual(['M'])
      expect(optionLabels(picker('Configuration'))).toHaveLength(1)
    })

    it('lists the errors and stays in Trace mode when the trace can’t be exported', async () => {
      const resize = stubResize()
      const user = await enterTraceMode()
      await pickTemplate(user, 'single-pivot')
      placeGhosts(resize)
      const topology = panel(/^topology$/i)
      await user.click(within(topology).getByRole('checkbox', { name: 'swingarm has mainPivot' }))
      await user.click(within(topology).getByRole('checkbox', { name: 'swingarm has rearAxle' }))

      await send(user)

      expect(screen.getByRole('heading', { name: 'Trace a bike' })).toBeVisible()
      expect(within(panel(/^export and import$/i)).getByRole('alert')).toHaveTextContent(
        /at least 2 points/,
      )
      await user.click(screen.getByRole('button', { name: 'Back to bike' }))
      expect(within(picker('Brand')).queryByRole('option', { name: 'Loaded bikes' })).toBeNull()
    })

    it('replaces an earlier send of the same bike, and adds another size', async () => {
      const resize = stubResize()
      const user = await enterTraceMode()
      await pickTemplate(user, 'single-pivot')
      placeGhosts(resize)
      await send(user)
      await user.click(screen.getByRole('button', { name: 'Trace a bike' }))
      await setTraceField(user, 'Reach', '495')
      await send(user)

      expect(screen.getByRole('spinbutton', { name: 'Reach' })).toHaveValue(495)
      expect(optionLabels(picker('Model'))).toHaveLength(1)
      expect(optionLabels(picker('Size'))).toEqual(['M'])

      await user.click(screen.getByRole('button', { name: 'Trace a bike' }))
      await setTraceField(user, 'Size', 'XL')
      await send(user)
      expect(optionLabels(picker('Size'))).toEqual(['M', 'XL'])
      expect(picker('Size')).toHaveDisplayValue('XL')
    })

    it('keeps the trace, and the sent bike is a snapshot of it', async () => {
      const resize = stubResize()
      const user = await enterTraceMode()
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await pickTemplate(user, 'single-pivot')
      placeGhosts(resize)
      await setTraceField(user, 'Reach', '490')
      await send(user)

      await user.click(screen.getByRole('button', { name: 'Trace a bike' }))
      expect(screen.getByText('2000 × 1200 px')).toBeInTheDocument()
      expect(within(panel(/^geometry$/i)).getByRole('spinbutton', { name: 'Reach' })).toHaveValue(
        490,
      )
      await setTraceField(user, 'Reach', '500')
      await user.click(screen.getByRole('button', { name: 'Back to bike' }))
      expect(screen.getByRole('spinbutton', { name: 'Reach' })).toHaveValue(490)
    })
  })

  it('re-imports an exported tracing project as it was', async () => {
    const downloads = captureDownloads()
    const resize = stubResize()
    const user = await enterTraceMode()
    await loadPhoto(user)
    await calibrateAtTwoMmPerPixel(user)
    await pickTemplate(user, 'single-pivot')
    await user.clear(pointField('mainPivot X'))
    await user.type(pointField('mainPivot X'), '-45{Enter}')

    const file = panel(/^export and import$/i)
    await user.click(within(file).getByRole('button', { name: 'Export tracing project' }))
    expect(downloads.map((d) => d.filename)).toEqual(['M.trace.json'])
    const saved = await downloads[0]!.blob.text()

    // Move on: another template, and a point removed.
    await pickTemplate(user, 'horst-4-bar')
    await user.click(within(panel(/^points$/i)).getByRole('button', { name: 'Remove mainPivot' }))
    expect(within(panel(/^points$/i)).queryByText('mainPivot')).not.toBeInTheDocument()

    await user.upload(
      within(file).getByLabelText('Import file'),
      new File([saved], 'M.trace.json', { type: 'application/json' }),
    )
    await replaceIfAsked(user)
    expect(await within(file).findByText(/Opened the tracing project/)).toBeInTheDocument()
    expect(pointField('mainPivot X')).toHaveValue(-45)
    expect(pointField('mainPivot Y')).toHaveValue(70.1)
    expect(within(panel(/^points$/i)).queryByText('horstPivot')).not.toBeInTheDocument()
    expect(screen.getByText('2000 × 1200 px')).toBeInTheDocument()
    expect(within(panel(/^calibration$/i)).getByText('2.000 mm/px')).toBeInTheDocument()
    expect(pointEntry('shockFrameEye')).toHaveTextContent('unplaced')

    // Once placed, the exported bike file opens too, every point typed.
    placeGhosts(resize)
    await user.click(within(file).getByRole('button', { name: 'Export bike file' }))
    await user.upload(
      within(file).getByLabelText('Import file'),
      new File([await downloads[1]!.blob.text()], 'M.json', { type: 'application/json' }),
    )
    await replaceIfAsked(user)
    expect(await within(file).findByText(/Opened the bike file/)).toBeInTheDocument()
    expect(pointField('mainPivot X')).toHaveValue(-45)
    expect(pointEntry('rearAxle')).toHaveTextContent('typed')
    // Dragged onto the photo, it keeps that provenance.
    expect(
      within(panel(/^points$/i)).getByRole('combobox', { name: 'rearAxle source' }),
    ).toHaveValue('photo')
    expect(screen.getByRole('figure', { name: 'Leverage ratio' })).toBeInTheDocument()
  })

  it('reports a file that is neither a bike file nor a tracing project', async () => {
    const user = await enterTraceMode()
    const file = panel(/^export and import$/i)
    await user.upload(
      within(file).getByLabelText('Import file'),
      new File(['{"hello": 1}'], 'other.json', { type: 'application/json' }),
    )
    expect(await within(file).findByRole('alert')).toHaveTextContent(/Not a bike file/)
  })

  it('opens the selected library bike, populating its points and linkage', async () => {
    const user = await enterTraceMode()
    const file = panel(/^export and import$/i)
    await user.click(within(file).getByRole('button', { name: /^Open Generic Trail M/ }))

    expect(pointField('mainPivot X')).toHaveValue(-55)
    expect(pointField('rockerPivot Y')).toHaveValue(330)
    const topology = panel(/^topology$/i)
    expect(
      within(topology).getByRole('checkbox', { name: 'rocker has seatstayPivot' }),
    ).toBeChecked()
    expect(within(topology).getByText(/Flip chips kept as opened: Shock mount/)).toBeVisible()
    expect(screen.getByRole('figure', { name: 'Leverage ratio' })).toBeInTheDocument()
  })

  describe('outlines', () => {
    /** Clicks out a ring of screen points while an outline or hole is being drawn. */
    function clickRing(ring: readonly [number, number][]) {
      for (const [x, y] of ring) clickPhoto(x, y)
    }
    function dragPhoto(from: [number, number], to: [number, number]) {
      const canvas = photoCanvas()
      fireEvent.pointerDown(canvas, { button: 0, clientX: from[0], clientY: from[1], pointerId: 1 })
      fireEvent.pointerMove(canvas, { clientX: to[0], clientY: to[1], pointerId: 1 })
      fireEvent.pointerUp(canvas, { clientX: to[0], clientY: to[1], pointerId: 1 })
    }

    const PATH: [number, number][] = [
      [770, 600],
      [990, 575],
      [985, 550],
      [775, 570],
    ]
    const HOLE: [number, number][] = [
      [850, 585],
      [900, 575],
      [860, 570],
    ]

    /** A swingarm outline with a hole, on the single-pivot template at 2 mm/px. */
    async function outlineSwingarm(user: User) {
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await pickTemplate(user, 'single-pivot')
      const outlines = panel(/^outlines$/i)
      await user.selectOptions(within(outlines).getByRole('combobox', { name: 'Outline body' }), [
        'swingarm',
      ])
      await user.click(within(outlines).getByRole('button', { name: 'Draw outline' }))
      clickRing(PATH)
      await user.click(within(outlines).getByRole('button', { name: 'Finish' }))
      await user.click(within(outlines).getByRole('button', { name: 'Add hole to outline 1' }))
      clickRing(HOLE)
      await user.click(within(outlines).getByRole('button', { name: 'Finish' }))
      return outlines
    }

    it('adds an outline with a hole for a body, previewing its smoothed fill', async () => {
      const resize = stubResize()
      const user = await enterTraceMode()
      const outlines = await outlineSwingarm(user)
      ctx.calls.length = 0
      act(() => resize(1000, 600))

      expect(within(outlines).getByRole('listitem', { name: 'Outline 1' })).toHaveTextContent(
        'swingarm: 4 vertices, 1 hole',
      )
      const fills = ctx.calls.filter((c) => c.name === 'fill' && c.args[0] === 'evenodd')
      expect(fills.length).toBeGreaterThan(0)
      expect(ctx.calls.some((c) => c.name === 'bezierCurveTo')).toBe(true)
    })

    it('drags, inserts and deletes vertices', async () => {
      const downloads = captureDownloads()
      const user = await enterTraceMode()
      const outlines = await outlineSwingarm(user)
      await user.click(within(outlines).getByRole('button', { name: 'Edit outline 1' }))

      dragPhoto([770, 600], [760, 610])
      // The handle midway along the curve from (760, 610) to (990, 575) inserts a vertex.
      const mid = {
        x: (-775 + 9 * 760 + 9 * 990 - 985) / 16,
        y: (-570 + 9 * 610 + 9 * 575 - 550) / 16,
      }
      dragPhoto([mid.x, mid.y], [880, 620])
      expect(within(outlines).getByRole('listitem', { name: 'Outline 1' })).toHaveTextContent(
        '5 vertices',
      )
      // The last vertex dragged is selected; deleting it leaves the first edit.
      await user.click(within(outlines).getByRole('button', { name: 'Delete vertex' }))
      expect(within(outlines).getByRole('listitem', { name: 'Outline 1' })).toHaveTextContent(
        '4 vertices',
      )

      await user.click(
        within(panel(/^export and import$/i)).getByRole('button', {
          name: 'Export tracing project',
        }),
      )
      const project = JSON.parse(await downloads[0]!.blob.text())
      expect(project.outlines[0].path).toEqual([
        { x: 760, y: 610 },
        { x: 990, y: 575 },
        { x: 985, y: 550 },
        { x: 775, y: 570 },
      ])
    })

    it('exports the outline anchored to its body, and shows it again on re-import', async () => {
      const downloads = captureDownloads()
      const resize = stubResize()
      const user = await enterTraceMode()
      await outlineSwingarm(user)
      placeGhosts(resize)

      const file = panel(/^export and import$/i)
      await user.click(within(file).getByRole('button', { name: 'Export bike file' }))
      const parsed = parseBikeFile(JSON.parse(await downloads[0]!.blob.text()))
      if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
      const suspension = parsed.bike.configurations[0]!.suspension!
      const swingarm = suspension.bodies.find((b) => b.id === 'swingarm')!.points
      const [outline] = suspension.outlines!
      expect(outline!.body).toBe('swingarm')
      expect(outline!.path).toHaveLength(4)
      expect(outline!.holes).toHaveLength(1)
      for (const vertex of [...outline!.path, ...outline!.holes![0]!]) {
        expect(swingarm).toContain(vertex.a)
        expect(swingarm).toContain(vertex.b)
      }

      await pickTemplate(user, 'horst-4-bar')
      const outlines = panel(/^outlines$/i)
      expect(within(outlines).queryByRole('listitem')).not.toBeInTheDocument()

      await user.upload(
        within(file).getByLabelText('Import file'),
        new File([await downloads[0]!.blob.text()], 'M.json', { type: 'application/json' }),
      )
      await replaceIfAsked(user)
      expect(await within(file).findByText(/Opened the bike file/)).toBeInTheDocument()
      expect(within(outlines).getByRole('listitem', { name: 'Outline 1' })).toHaveTextContent(
        'swingarm: 4 vertices, 1 hole',
      )
    })

    it('guesses an outline for the frame and each link without one', async () => {
      const resize = stubResize()
      const user = await enterTraceMode()
      const outlines = panel(/^outlines$/i)
      const guess = () => within(outlines).getByRole('button', { name: 'Guess outlines' })
      expect(guess()).toBeDisabled()
      expect(within(outlines).getByText('Pick a topology first.')).toBeInTheDocument()

      await pickTemplate(user, 'horst-4-bar')
      placeGhosts(resize)
      expect(guess()).toBeEnabled()
      await user.click(guess())
      const items = () =>
        within(outlines)
          .getAllByRole('listitem')
          .map((li) => li.textContent)
      expect(items()).toEqual([
        expect.stringMatching(/^frame: \d+ vertices, 1 hole/),
        expect.stringMatching(/^chainstay: \d+ vertices/),
        expect.stringMatching(/^seatstay: \d+ vertices/),
        expect.stringMatching(/^rocker: \d+ vertices/),
      ])
      expect(guess()).toBeDisabled()
      expect(within(outlines).getByText('Every body already has an outline.')).toBeInTheDocument()

      // Deleting one and guessing again re-guesses only that body.
      await user.click(within(outlines).getByRole('button', { name: 'Remove outline 1' }))
      await user.click(guess())
      expect(items()).toEqual([
        expect.stringMatching(/^chainstay:/),
        expect.stringMatching(/^seatstay:/),
        expect.stringMatching(/^rocker:/),
        expect.stringMatching(/^frame: \d+ vertices, 1 hole/),
      ])
    })
  })

  describe('zoom loupe', () => {
    /** The calls of the canvas's last full redraw, which starts by filling the background. */
    function lastFrame() {
      const starts = ctx.calls.flatMap((c, i) =>
        c.name === 'fillRect' && c.args[0] === 0 && c.args[1] === 0 ? [i] : [],
      )
      return ctx.calls.slice(starts.at(-1) ?? 0)
    }

    /**
     * The loupe in the last frame, if drawn: its centre, and the photo position
     * at that centre, checked to be magnified ~3.5× from the main view.
     */
    function drawnLoupe() {
      const frame = lastFrame()
      const clip = frame.findIndex((c) => c.name === 'clip')
      if (clip < 0) return null
      const circle = frame
        .slice(0, clip)
        .filter((c) => c.name === 'arc')
        .at(-1)!
      const [cx, cy] = circle.args as number[]
      const imageTransforms = frame
        .filter((c, i) => c.name === 'setTransform' && frame[i + 1]?.name === 'drawImage')
        .map((c) => c.args as number[])
      expect(imageTransforms).toHaveLength(2)
      const [main, zoomed] = imageTransforms as [number[], number[]]
      expect(zoomed[0]! / main[0]!).toBeCloseTo(3.5)
      const photo = { x: (cx! - zoomed[4]!) / zoomed[0]!, y: (cy! - zoomed[5]!) / zoomed[3]! }
      // Where that photo position is on the main view.
      const screenAt = { x: main[4]! + photo.x * main[0]!, y: main[5]! + photo.y * main[3]! }
      return { centre: { x: cx!, y: cy! }, screenAt }
    }

    /** True if strokes cross at a point, horizontally and vertically. */
    function crosshairAt(at: Point) {
      const segments = ctx.strokedPaths().flatMap((p) => p.segments)
      const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
      const horizontal = segments.some(([p, q]) => near(p.y, at.y) && near(q.y, at.y))
      const vertical = segments.some(([p, q]) => near(p.x, at.x) && near(q.x, at.x))
      return horizontal && vertical
    }

    function hover(x: number, y: number) {
      fireEvent.pointerMove(photoCanvas(), { clientX: x, clientY: y, pointerId: 1 })
    }

    async function photoOnSizedCanvas() {
      const resize = stubResize()
      const user = await enterTraceMode()
      await loadPhoto(user)
      act(() => resize(1000, 600))
      return user
    }

    it('magnifies the photo under the cursor, with a crosshair, while a landmark is armed', async () => {
      const user = await photoOnSizedCanvas()
      await user.click(within(panel(/^calibration$/i)).getByRole('button', { name: 'Place bb' }))
      ctx.calls.length = 0
      hover(400, 300)

      const loupe = drawnLoupe()
      expect(loupe).not.toBeNull()
      expect(loupe!.screenAt.x).toBeCloseTo(400)
      expect(loupe!.screenAt.y).toBeCloseTo(300)
      expect(Math.hypot(loupe!.centre.x - 400, loupe!.centre.y - 300)).toBeLessThan(150)
      expect(crosshairAt(loupe!.centre)).toBe(true)

      // Gone once the pointer leaves the canvas.
      fireEvent.pointerLeave(photoCanvas(), { pointerId: 1 })
      expect(drawnLoupe()).toBeNull()
    })

    it('shows nothing while nothing is armed or dragged', async () => {
      const user = await photoOnSizedCanvas()
      hover(400, 300)
      expect(drawnLoupe()).toBeNull()

      // Placing the armed landmark disarms it, and the loupe goes.
      await user.click(within(panel(/^calibration$/i)).getByRole('button', { name: 'Place bb' }))
      hover(400, 300)
      expect(drawnLoupe()).not.toBeNull()
      clickPhoto(400, 300)
      hover(410, 300)
      expect(drawnLoupe()).toBeNull()
    })

    it('follows a marker being dragged, and goes when it is let go', async () => {
      const user = await photoOnSizedCanvas()
      await user.click(within(panel(/^calibration$/i)).getByRole('button', { name: 'Place bb' }))
      clickPhoto(400, 300)
      const bb = drawnAt('bb')

      const canvas = photoCanvas()
      fireEvent.pointerDown(canvas, { button: 0, clientX: bb.x, clientY: bb.y, pointerId: 1 })
      fireEvent.pointerMove(canvas, { clientX: bb.x + 30, clientY: bb.y + 20, pointerId: 1 })
      const loupe = drawnLoupe()
      expect(loupe).not.toBeNull()
      expect(loupe!.screenAt.x).toBeCloseTo(bb.x + 30)
      expect(loupe!.screenAt.y).toBeCloseTo(bb.y + 20)

      fireEvent.pointerUp(canvas, { clientX: bb.x + 30, clientY: bb.y + 20, pointerId: 1 })
      expect(drawnLoupe()).toBeNull()
    })

    it('shows while clicking out outline vertices', async () => {
      const user = await photoOnSizedCanvas()
      await pickTemplate(user, 'single-pivot')
      const outlines = panel(/^outlines$/i)
      await user.selectOptions(within(outlines).getByRole('combobox', { name: 'Outline body' }), [
        'swingarm',
      ])
      await user.click(within(outlines).getByRole('button', { name: 'Draw outline' }))
      clickPhoto(300, 300)
      hover(350, 320)

      const loupe = drawnLoupe()
      expect(loupe).not.toBeNull()
      expect(loupe!.screenAt.x).toBeCloseTo(350)
      expect(loupe!.screenAt.y).toBeCloseTo(320)
    })
  })

  describe('pasting a geometry table', () => {
    const geometry = () => panel(/^geometry$/i)
    const field = (name: string) => within(geometry()).getByRole('spinbutton', { name })
    const grid = () => within(geometry()).queryByRole('table', { name: 'Pasted geometry table' })

    async function paste(user: User) {
      await user.click(within(geometry()).getByRole('textbox', { name: 'Paste geometry table' }))
      await user.paste(PASTED_TABLE)
      return grid()!
    }

    it('previews the table, then applies the chosen column as one undoable step', async () => {
      const user = await enterTraceMode()
      const before = {
        reach: (field('Reach') as HTMLInputElement).valueAsNumber,
        size: (within(geometry()).getByRole('textbox', { name: 'Size' }) as HTMLInputElement).value,
      }
      expect(before).not.toEqual({ reach: 434, size: 'M' })
      const table = await paste(user)

      expect(
        within(table)
          .getAllByRole('columnheader')
          .map((h) => h.textContent),
      ).toEqual([
        'Field',
        'XS',
        'S',
        'M · 29"',
        'M · 27.5"',
        'L · 29"',
        'L · 27.5"',
        'XL · 29"',
        'XL · 27.5"',
      ])
      const rowOf = (name: RegExp) => within(table).getByRole('row', { name })
      expect(within(rowOf(/^Stack/)).getByText('check')).toBeInTheDocument()
      expect(within(rowOf(/^Reach/)).queryByText('check')).not.toBeInTheDocument()
      // The Rise/Drop row shows the drop, positive down.
      expect(
        within(within(rowOf(/^BB drop/)).getAllByRole('cell')[2]!).getByRole('textbox'),
      ).toHaveValue('33')
      const unused = within(geometry()).getByRole('list', { name: 'Not used' })
      expect(
        within(unused)
          .getAllByRole('listitem')
          .map((li) => li.textContent),
      ).toEqual(['Travel (mm front/mm rear): rear', 'SOH Standover', 'Stem Length', 'Crank Length'])
      // Nothing changes until Apply.
      expect(field('Reach')).toHaveValue(before.reach)

      await user.selectOptions(
        within(geometry()).getByRole('combobox', { name: 'Tracing column' }),
        'M · 29"',
      )
      await user.click(within(geometry()).getByRole('button', { name: 'Apply table' }))
      expect(grid()).not.toBeInTheDocument()
      expect(field('Reach')).toHaveValue(434)
      expect(field('BB drop')).toHaveValue(33)
      expect(field('Axle to crown')).toHaveValue(569)
      expect(field('Fork travel')).toHaveValue(160)
      expect(field('Published wheelbase')).toHaveValue(1188)
      expect(within(geometry()).getByRole('textbox', { name: 'Size' })).toHaveValue('M')
      expect(within(geometry()).getByRole('combobox', { name: 'Front rim' })).toHaveValue('29')

      await user.click(screen.getByRole('button', { name: 'Undo' }))
      expect(field('Reach')).toHaveValue(before.reach)
      expect(within(geometry()).getByRole('textbox', { name: 'Size' })).toHaveValue(before.size)
    })

    it('applies edited cells, marking an edited row', async () => {
      const user = await enterTraceMode()
      const table = await paste(user)
      const rowOf = (name: RegExp) => within(table).getByRole('row', { name })
      await user.selectOptions(
        within(geometry()).getByRole('combobox', { name: 'Tracing column' }),
        'M · 29"',
      )
      const stack = within(table).getByRole('textbox', { name: 'Stack, M · 29"' })
      await user.clear(stack)
      await user.type(stack, '611')
      expect(within(rowOf(/^Stack/)).getByText('edited')).toBeInTheDocument()
      // Still highlighted for checking.
      expect(within(rowOf(/^Stack/)).getByText('check')).toBeInTheDocument()
      expect(within(rowOf(/^Reach/)).queryByText('edited')).not.toBeInTheDocument()

      await user.click(within(geometry()).getByRole('button', { name: 'Apply table' }))
      expect(field('Stack')).toHaveValue(611)
    })

    it('applies a separate Photo shows column to calibration, which can be cleared', async () => {
      const user = await enterTraceMode()
      const photographed = () =>
        within(geometry()).queryByRole('note', { name: 'Photographed bike' })
      await paste(user)
      await user.selectOptions(
        within(geometry()).getByRole('combobox', { name: 'Tracing column' }),
        'M · 29"',
      )
      await user.selectOptions(
        within(geometry()).getByRole('combobox', { name: 'Photo shows' }),
        'L · 29"',
      )
      await user.click(within(geometry()).getByRole('button', { name: 'Apply table' }))
      expect(field('Reach')).toHaveValue(434)
      expect(within(geometry()).getByRole('textbox', { name: 'Size' })).toHaveValue('M')
      expect(photographed()).toHaveTextContent('Photo shows L · 29"')

      await user.click(
        within(photographed()!).getByRole('button', { name: 'Clear photographed bike' }),
      )
      expect(photographed()).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Undo' }))
      expect(photographed()).toHaveTextContent('Photo shows L · 29"')
      // Applying the whole table was one step.
      await user.click(screen.getByRole('button', { name: 'Undo' }))
      expect(photographed()).not.toBeInTheDocument()
      expect(field('Reach')).not.toHaveValue(434)
    })

    it('changes nothing on Cancel', async () => {
      const user = await enterTraceMode()
      const reach = (field('Reach') as HTMLInputElement).valueAsNumber
      await paste(user)
      await user.click(within(geometry()).getByRole('button', { name: 'Cancel' }))
      expect(grid()).not.toBeInTheDocument()
      expect(field('Reach')).toHaveValue(reach)
      expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled()
    })
  })

  describe('undo and redo', () => {
    const undo = () => screen.getByRole('button', { name: 'Undo' })
    const redo = () => screen.getByRole('button', { name: 'Redo' })
    const hasPoint = (name: string) =>
      within(panel(/^points$/i)).queryByRole('spinbutton', { name: `${name} X` }) !== null

    it('undoes and redoes with the buttons, disabled when there is nothing to do', async () => {
      const user = await enterTraceMode()
      expect(undo()).toBeDisabled()
      expect(redo()).toBeDisabled()

      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await addPoint(user, 'mainPivot', 1025, 450)
      expect(undo()).toBeEnabled()

      await user.click(undo())
      expect(hasPoint('mainPivot')).toBe(false)
      expect(redo()).toBeEnabled()
      await user.click(redo())
      expect(pointField('mainPivot X')).toHaveValue(50)
      expect(redo()).toBeDisabled()
    })

    it('takes Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y, except while typing in a field', async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await addPoint(user, 'mainPivot', 1025, 450)

      const newPoint = within(panel(/^points$/i)).getByRole('textbox', { name: 'New point' })
      await user.click(newPoint)
      await user.keyboard('{Control>}z{/Control}')
      expect(hasPoint('mainPivot')).toBe(true)
      newPoint.blur()

      await user.keyboard('{Control>}z{/Control}')
      expect(hasPoint('mainPivot')).toBe(false)
      await user.keyboard('{Control>}{Shift>}Z{/Shift}{/Control}')
      expect(hasPoint('mainPivot')).toBe(true)
      await user.keyboard('{Control>}z{/Control}')
      expect(hasPoint('mainPivot')).toBe(false)
      await user.keyboard('{Control>}y{/Control}')
      expect(hasPoint('mainPivot')).toBe(true)
    })

    it('leaves the trace alone on Ctrl+Z in the bike view', async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      await user.click(screen.getByRole('button', { name: 'Back to bike' }))
      await user.keyboard('{Control>}z{/Control}')
      await user.click(screen.getByRole('button', { name: 'Trace a bike' }))
      expect(screen.getByText('2000 × 1200 px')).toBeInTheDocument()
    })

    it('undoes a whole drag as one step', async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await addPoint(user, 'mainPivot', 1025, 450)

      const canvas = photoCanvas()
      fireEvent.pointerDown(canvas, { button: 0, clientX: 1026, clientY: 451, pointerId: 1 })
      for (const x of [1031, 1041, 1051]) {
        fireEvent.pointerMove(canvas, { clientX: x, clientY: 451, pointerId: 1 })
      }
      fireEvent.pointerUp(canvas, { clientX: 1051, clientY: 451, pointerId: 1 })
      expect(pointField('mainPivot X')).toHaveValue(100)

      await user.click(undo())
      expect(pointField('mainPivot X')).toHaveValue(50)
      expect(pointField('mainPivot Y')).toHaveValue(300)
    })

    it('undoes a template pick, restoring the topology and points before it', async () => {
      const user = await enterTraceMode()
      await addPoint(user, 'mainPivot', 10, 20)
      await pickTemplate(user, 'single-pivot')
      expect(within(panel(/^topology$/i)).getByText(/^Mobility/)).toBeInTheDocument()
      expect(hasPoint('rearAxle')).toBe(true)

      await user.click(undo())
      expect(within(panel(/^topology$/i)).queryByText(/^Mobility/)).not.toBeInTheDocument()
      expect(hasPoint('rearAxle')).toBe(false)
      expect(hasPoint('mainPivot')).toBe(true)
    })

    it('restores the photo on redo after undoing past its load', async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      await user.click(undo())
      expect(screen.queryByText('2000 × 1200 px')).not.toBeInTheDocument()
      await user.click(redo())
      expect(screen.getByText('2000 × 1200 px')).toBeInTheDocument()
      expect(screen.queryByText(/Load v10.png again/)).not.toBeInTheDocument()
    })
  })

  describe('replacing a trace with work', () => {
    const dialog = () => screen.queryByRole('dialog', { name: 'Replace the trace?' })
    const openLibrary = (user: User) =>
      user.click(
        within(panel(/^export and import$/i)).getByRole('button', {
          name: /^Open Generic Trail M/,
        }),
      )
    const importBikeFile = async (user: User) => {
      const bike = JSON.stringify(LIBRARY['generic/trail/M.json'])
      await user.upload(
        within(panel(/^export and import$/i)).getByLabelText('Import file'),
        new File([bike], 'M.json', { type: 'application/json' }),
      )
    }
    const clickTemplate = async (user: User, id = 'single-pivot') => {
      const topology = panel(/^topology$/i)
      await user.selectOptions(within(topology).getByRole('combobox', { name: 'Template' }), [id])
      await user.click(within(topology).getByRole('button', { name: 'Use template' }))
    }

    it.each<[string, (user: User) => Promise<void>]>([
      ['opening a library bike', openLibrary],
      ['importing a file', importBikeFile],
    ])('asks before %s, keeping the trace on Cancel', async (_, replace) => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await replace(user)

      const asked = await screen.findByRole('dialog', { name: 'Replace the trace?' })
      expect(asked).toHaveTextContent(/This replaces your current trace/)
      await user.click(within(asked).getByRole('button', { name: 'Cancel' }))
      expect(dialog()).not.toBeInTheDocument()
      expect(within(panel(/^calibration$/i)).getByText('2.000 mm/px')).toBeInTheDocument()
      expect(within(panel(/^topology$/i)).queryByText(/^Mobility/)).not.toBeInTheDocument()

      await replace(user)
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace' }),
      )
      expect(dialog()).not.toBeInTheDocument()
      expect(within(panel(/^topology$/i)).getByText(/^Mobility/)).toBeInTheDocument()
    })

    it('asks before picking a template over another, but not over a calibrated photo', async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      // Only the linkage is replaced, and there's none yet.
      await clickTemplate(user)
      expect(dialog()).not.toBeInTheDocument()
      expect(pointEntry('flexPivot')).toBeInTheDocument()

      await clickTemplate(user, 'plain-single-pivot')
      const asked = await screen.findByRole('dialog', { name: 'Replace the trace?' })
      await user.click(within(asked).getByRole('button', { name: 'Cancel' }))
      expect(pointEntry('flexPivot')).toBeInTheDocument()

      await clickTemplate(user, 'plain-single-pivot')
      await user.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace' }),
      )
      expect(() => pointEntry('flexPivot')).toThrow()
      expect(pointEntry('shockSwingarmEye')).toBeInTheDocument()
    })

    it('starts the linkage again when the same template is picked over it', async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await clickTemplate(user)
      await user.clear(pointField('mainPivot X'))
      await user.type(pointField('mainPivot X'), '-45{Enter}')
      expect(pointEntry('mainPivot')).toHaveTextContent('placed')

      await clickTemplate(user)
      const asked = await screen.findByRole('dialog', { name: 'Replace the trace?' })
      expect(asked).toHaveTextContent(/starts the linkage again/)
      await user.click(within(asked).getByRole('button', { name: 'Replace' }))
      expect(pointEntry('mainPivot')).toHaveTextContent('unplaced')
      expect(pointField('mainPivot X')).not.toHaveValue(-45)

      await user.click(screen.getByRole('button', { name: 'Undo' }))
      expect(pointField('mainPivot X')).toHaveValue(-45)
    })

    it.each<[string, (user: User) => Promise<void>]>([
      ['opening a library bike', openLibrary],
      ['importing a file', importBikeFile],
      ['picking a template', (user) => clickTemplate(user)],
    ])('replaces a fresh trace without asking when %s', async (_, replace) => {
      const user = await enterTraceMode()
      await replace(user)
      expect(await within(panel(/^topology$/i)).findByText(/^Mobility/)).toBeInTheDocument()
      expect(dialog()).not.toBeInTheDocument()
    })
  })

  describe('removing a point', () => {
    it("offers no Remove on a ghost the linkage needs, but clears it once it's placed", async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await pickTemplate(user, 'single-pivot')
      const remove = () =>
        within(pointEntry('shockFrameEye')).queryByRole('button', { name: 'Remove shockFrameEye' })
      expect(remove()).not.toBeInTheDocument()

      await user.clear(pointField('shockFrameEye X'))
      await user.type(pointField('shockFrameEye X'), '100{Enter}')
      expect(pointEntry('shockFrameEye')).not.toHaveTextContent('unplaced')
      await user.click(remove()!)
      expect(pointEntry('shockFrameEye')).toHaveTextContent('unplaced')
      expect(remove()).not.toBeInTheDocument()
    })

    it('reuses a calibration landmark as the linkage point it also is', async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await pickTemplate(user, 'single-pivot')
      // The rear axle was placed for calibration, so the linkage has it already.
      expect(pointEntry('rearAxle')).not.toHaveTextContent('unplaced')
      expect(pointEntry('rearAxle')).toHaveTextContent('same as the rearAxle landmark')

      // The shock eye placed as a point places its landmark too.
      await user.click(within(pointEntry('shockFrameEye')).getByRole('button', { name: /^Place/ }))
      clickPhoto(500, 300)
      const calibration = panel(/^calibration$/i)
      expect(
        within(calibration).getByRole('button', { name: 'Clear shockBodyEye' }),
      ).toBeInTheDocument()

      // Removing the point takes its landmark with it.
      await user.click(
        within(pointEntry('shockFrameEye')).getByRole('button', { name: 'Remove shockFrameEye' }),
      )
      expect(pointEntry('shockFrameEye')).toHaveTextContent('unplaced')
      expect(
        within(calibration).queryByRole('button', { name: 'Clear shockBodyEye' }),
      ).not.toBeInTheDocument()
    })

    it('drops an unplaced pivot from the linkage', async () => {
      const user = await enterTraceMode()
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await pickTemplate(user, 'single-pivot')
      await user.click(
        within(pointEntry('mainPivot')).getByRole('button', { name: 'Remove mainPivot' }),
      )
      expect(() => pointEntry('mainPivot')).toThrow()
    })
  })

  describe('drafts', () => {
    const NAME = 'Generic Trail · M · 29"'
    const draftsPanel = () => panel(/^drafts$/i)
    const draft = (name: string) => within(draftsPanel()).getByRole('listitem', { name })
    /** Waits out the autosave until the store holds `count` drafts. */
    const saved = (store: DraftStore, count: number) =>
      waitFor(async () => expect(await store.list()).toHaveLength(count), { timeout: 2000 })
    const settle = () => new Promise((resolve) => setTimeout(resolve, 700))

    it('saves the first change as a draft, and reopens the latest with its photo', async () => {
      const store = memoryDraftStore()
      const user = await enterTraceMode(store)
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await settle()
      expect(await store.list()).toMatchObject([{ name: NAME }])
      expect(draft(NAME)).toHaveTextContent(/Edited/)

      cleanup()
      const again = await renderApp(store)
      await openTrace(again)
      expect(await screen.findByText('2000 × 1200 px')).toBeInTheDocument()
      expect(within(panel(/^calibration$/i)).getByText('2.000 mm/px')).toBeInTheDocument()
      await waitFor(() => expect(screen.queryByText(/Load v10.png again/)).not.toBeInTheDocument())
      expect(draft(NAME)).toBeInTheDocument()
    })

    it("keeps a reopened draft's photo stored when undo brings it back after another", async () => {
      const store = memoryDraftStore()
      const first = createHash('sha256').update(PHOTO_BYTES).digest('hex')
      let user = await enterTraceMode(store)
      await loadPhoto(user)
      await saved(store, 1)
      cleanup()

      user = await renderApp(store)
      await openTrace(user)
      await screen.findByText('2000 × 1200 px')
      await user.upload(
        screen.getByLabelText('Photo file'),
        new File(['another photo'], 'other.png', { type: 'image/png' }),
      )
      await waitFor(async () => expect(await store.getPhoto(first)).toBeNull(), { timeout: 2000 })

      await user.click(screen.getByRole('button', { name: 'Undo' }))
      await waitFor(async () => expect(await store.getPhoto(first)).not.toBeNull(), {
        timeout: 2000,
      })
      expect(screen.queryByText(/Photo not saved/)).not.toBeInTheDocument()
    })

    it('creates no draft for a visit that changes nothing', async () => {
      const store = memoryDraftStore()
      const user = await enterTraceMode(store)
      await user.click(screen.getByRole('button', { name: 'Back to bike' }))
      await settle()
      expect(await store.list()).toEqual([])
    })

    it('opens, renames and deletes drafts, and starts new traces from the selected bike', async () => {
      const store = memoryDraftStore()
      const user = await enterTraceMode(store)
      await loadPhoto(user)
      await saved(store, 1)

      await user.click(within(draft(NAME)).getByRole('button', { name: 'Rename' }))
      const field = within(draftsPanel()).getByRole('textbox', { name: 'Draft name' })
      await user.clear(field)
      await user.type(field, 'With photo{Enter}')
      expect(draft('With photo')).toBeInTheDocument()

      // A new trace of another bike, chosen in the main view.
      await user.click(screen.getByRole('button', { name: 'Back to bike' }))
      await user.selectOptions(screen.getByRole('combobox', { name: 'Brand' }), 'Acme')
      await screen.findByRole('option', { name: 'Ridge 2025', selected: true })
      await openTrace(user)
      await user.click(within(draftsPanel()).getByRole('button', { name: 'New trace' }))
      expect(await screen.findByText(/Calibrating against the Acme Ridge/)).toBeInTheDocument()
      expect(screen.queryByText('2000 × 1200 px')).not.toBeInTheDocument()
      await addPoint(user, 'mainPivot', 10, 20)
      await saved(store, 2)
      // Further edits keep the user's name for the first draft.
      expect(draft('With photo')).toBeInTheDocument()
      const acme = () => within(draftsPanel()).getByRole('listitem', { name: /^Acme Ridge 2025/ })
      expect(acme()).toHaveTextContent('(open)')

      await user.click(within(draft('With photo')).getByRole('button', { name: 'Open' }))
      expect(await screen.findByText('2000 × 1200 px')).toBeInTheDocument()
      expect(screen.getByText(/Calibrating against the Generic Trail/)).toBeInTheDocument()

      expect(acme()).not.toHaveTextContent('(open)')
      await user.click(within(acme()).getByRole('button', { name: 'Delete' }))
      const asked = screen.getByRole('dialog', { name: 'Delete the draft?' })
      await user.click(within(asked).getByRole('button', { name: 'Delete' }))
      await waitFor(() =>
        expect(
          within(draftsPanel())
            .getAllByRole('listitem')
            .map((li) => li.getAttribute('aria-label')),
        ).toEqual(['With photo']),
      )
      expect(await store.list()).toMatchObject([{ name: 'With photo' }])
    })

    it('keeps a half-typed URL or a cleared name out of the draft, so it still opens', async () => {
      const store = memoryDraftStore()
      const user = await enterTraceMode(store)
      await loadPhoto(user)
      const photoUrl = within(panel(/^photo$/i)).getByRole('textbox', { name: 'Source URL' })
      await user.type(photoUrl, 'www.norco.com')
      expect(photoUrl).toHaveValue('www.norco.com')
      expect(photoUrl).toHaveAttribute('aria-invalid', 'true')
      const geometry = panel(/^geometry$/i)
      const brand = within(geometry).getByRole('textbox', { name: 'Brand' })
      await user.clear(brand)
      expect(brand).toHaveAttribute('aria-invalid', 'true')
      await user.type(within(geometry).getByRole('textbox', { name: 'Geometry source URL' }), 'n')
      await settle()

      const [saved] = await store.list()
      const stored = (await store.load(saved!.id)) as TraceProject
      expect(parseTraceProject(stored).ok).toBe(true)
      expect(stored.photo?.url).toBeNull()
      expect(stored.bike.brand).toBe('Generic')

      cleanup()
      const again = await renderApp(store)
      await openTrace(again)
      expect(await screen.findByText('2000 × 1200 px')).toBeInTheDocument()
    })

    it('places the linkage points a reopened draft has as landmarks only', async () => {
      const store = memoryDraftStore()
      const user = await enterTraceMode(store)
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      await pickTemplate(user, 'single-pivot')
      await settle()
      // As saved before landmarks were shared: the rear axle placed only for calibration.
      const [first] = await store.list()
      const project = (await store.load(first!.id)) as TraceProject
      const points = { ...project.points }
      const provenance = { ...project.provenance }
      delete points.rearAxle
      delete provenance.rearAxle
      const { id, name, renamed } = first!
      await store.save({ id, name, renamed, project: { ...project, points, provenance } })

      cleanup()
      const again = await renderApp(store)
      await openTrace(again)
      await screen.findByText('2000 × 1200 px')
      expect(pointEntry('rearAxle')).not.toHaveTextContent('unplaced')
    })

    it("says why a draft can't be opened, keeping the trace that's open", async () => {
      const store = memoryDraftStore()
      const user = await enterTraceMode(store)
      await loadPhoto(user)
      await saved(store, 1)
      const [first] = await store.list()
      const project = (await store.load(first!.id)) as TraceProject
      await store.save({
        id: 'broken',
        name: 'Broken',
        renamed: true,
        project: { ...project, provenance: { ghostPivot: { source: 'photo', uncertainty: 1 } } },
      })
      // The next save lists it.
      await calibrateAtTwoMmPerPixel(user)
      await waitFor(() => expect(draft('Broken')).toBeInTheDocument(), { timeout: 2000 })

      await user.click(within(draft('Broken')).getByRole('button', { name: 'Open' }))
      const alert = await within(draftsPanel()).findByRole('alert')
      expect(alert).toHaveTextContent(/Couldn’t open “Broken”/)
      expect(alert).toHaveTextContent(/provenance\.ghostPivot: Point "ghostPivot" is neither/)
      expect(within(draft(NAME)).getByRole('button', { name: 'Open' })).toBeDisabled()
    })

    it('keeps the trace saved when the photo cannot be stored, and says so', async () => {
      const store: DraftStore = {
        ...memoryDraftStore(),
        putPhoto: () => Promise.reject(new DOMException('Full', 'QuotaExceededError')),
      }
      const user = await enterTraceMode(store)
      await loadPhoto(user)

      expect(
        await screen.findByText(/Photo not saved; reload it from file/, {}, { timeout: 2000 }),
      ).toBeInTheDocument()
      expect(screen.getByText(/delete old drafts/i)).toBeInTheDocument()
      expect(await store.list()).toHaveLength(1)
    })

    it('keeps editing without storage, saying drafts are not being saved', async () => {
      const user = await enterTraceMode(indexedDbDraftStore(undefined))
      expect(await screen.findByText(/Drafts aren’t being saved/)).toBeInTheDocument()
      await loadPhoto(user)
      await calibrateAtTwoMmPerPixel(user)
      expect(within(panel(/^calibration$/i)).getByText('2.000 mm/px')).toBeInTheDocument()
    })
  })

  it('exports a tracing project with errors, listing them as warnings', async () => {
    const downloads = captureDownloads()
    const user = await enterTraceMode()
    await loadPhoto(user)
    const calibration = panel(/^calibration$/i)
    await user.click(within(calibration).getByRole('button', { name: 'Place bb' }))
    clickPhoto(1000, 600)
    await addPoint(user, 'mainPivot', 1025, 450)

    const file = panel(/^export and import$/i)
    await user.click(within(file).getByRole('button', { name: 'Export tracing project' }))
    expect(downloads.map((d) => d.filename)).toEqual(['M.trace.json'])
    expect(JSON.parse(await downloads[0]!.blob.text()).calibration.landmarks).toHaveProperty('bb')
    expect(within(file).getByRole('list', { name: 'Export warnings' })).toHaveTextContent(
      /at least 2 landmarks/,
    )

    await user.click(within(file).getByRole('button', { name: 'Export bike file' }))
    expect(downloads).toHaveLength(1)
    expect(within(file).getByRole('alert')).toBeInTheDocument()
  })

  it('draws the photo, and each placed point where it was clicked', async () => {
    const resize = stubResize()
    const user = await enterTraceMode()
    await loadPhoto(user)
    act(() => resize(1000, 600))
    expect(ctx.calls.some((c) => c.name === 'drawImage')).toBe(true)

    await addPoint(user, 'mainPivot', 400, 250)
    const marker = [...ctx.calls].reverse().find((c) => c.name === 'arc' && c.args[2] === 6)
    expect(marker?.args.slice(0, 2)).toEqual([400, 250])
  })
})
