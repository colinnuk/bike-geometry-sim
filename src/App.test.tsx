import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import userEvent from '@testing-library/user-event'
import App from './App'
import { buildLibrary } from './library/buildLibrary'
import type { BikeFile } from './library/bikeSchema'
import { LIBRARY, NETWORK_ERROR, stubLibrary } from './test/library'
import { JACKSHAFT_BIKE } from './test/jackshaft'
import { recordingContext } from './test/recordingContext'
import type { Point } from './geometry/solve'
import { importBike } from './tracing/convert'
import type { TraceProject } from './tracing/traceSchema'

beforeEach(() => {
  stubLibrary()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** Renders the app and waits for the initial library bike to load. */
async function renderApp() {
  render(<App />)
  await screen.findByRole('slider', { name: 'Stack' })
}

/**
 * Renders and waits for the canvas, which mounts once a pose exists and can land
 * after the inputs. Until then a stubbed ResizeObserver still points at the last test's.
 */
async function renderAppWithCanvas() {
  await renderApp()
  await screen.findByRole('img', { name: /bike/i })
}

function picker(name: 'Brand' | 'Model' | 'Size' | 'Configuration') {
  return screen.getByRole('combobox', { name })
}

function optionLabels(select: HTMLElement) {
  return within(select)
    .getAllByRole('option')
    .map((o) => o.textContent)
}

function inputValue(name: string) {
  return Number((screen.getByRole('spinbutton', { name }) as HTMLInputElement).value)
}

async function waitForInput(name: string, value: number) {
  await vi.waitFor(() => expect(inputValue(name)).toBe(value))
}

function derivedValue(label: string) {
  const panel = screen.getByRole('region', { name: /derived geometry/i })
  return within(panel).getByText(label).nextElementSibling
}

describe('Derived panel', () => {
  it('shows the generic trail bike derived values with units', async () => {
    await renderApp()

    // Hand-checked for stack 625, reach 470, HA 64.5, SA 77, HT 110, CS 435,
    // drop 30, A-C 571, offset 44, 29 × 61 mm tyres.
    expect(derivedValue('Wheelbase')).toHaveTextContent('1237 mm')
    expect(derivedValue('Front centre')).toHaveTextContent('803 mm')
    expect(derivedValue('Trail')).toHaveTextContent('129 mm')
    expect(derivedValue('BB height')).toHaveTextContent('342 mm')
    expect(derivedValue('Effective top tube')).toHaveTextContent('614 mm')
    expect(derivedValue('Head angle')).toHaveTextContent('64.5°')
    expect(derivedValue('Seat angle')).toHaveTextContent('77.0°')
  })

  it('hides effective angles when the bike is barely pitched', async () => {
    await renderApp()

    expect(derivedValue('Head angle')).not.toHaveTextContent(/effective/i)
    expect(derivedValue('Seat angle')).not.toHaveTextContent(/effective/i)
  })

  it('shows reach, stack and chainstay, hiding effective values when barely pitched', async () => {
    await renderApp()

    expect(derivedValue('Reach')).toHaveTextContent('470 mm')
    expect(derivedValue('Stack')).toHaveTextContent('625 mm')
    expect(derivedValue('Reach')).not.toHaveTextContent(/effective/i)
    expect(derivedValue('Stack')).not.toHaveTextContent(/effective/i)
    expect(derivedValue('Chainstay')).toHaveTextContent('435 mm')
  })
})

function mmValue(label: string) {
  return Number(derivedValue(label)?.textContent?.replace(/[^\d.-]/g, ''))
}

describe('Editable inputs', () => {
  const inputs: [string, string][] = [
    ['Stack', '625'],
    ['Reach', '470'],
    ['Head angle', '64.5'],
    ['Seat angle', '77'],
    ['Head tube', '110'],
    ['Seat tube', '430'],
    ['Axle to crown', '571'],
    ['Fork offset', '44'],
    ['Front tyre width', '61'],
    ['Rear tyre width', '61'],
  ]

  it.each(inputs)(
    'has a %s slider and number field holding the trail bike value',
    async (name, value) => {
      await renderApp()

      expect(screen.getByRole('slider', { name })).toHaveValue(value)
      expect(screen.getByRole('spinbutton', { name })).toHaveValue(Number(value))
    },
  )

  it('has a rim select for each wheel', async () => {
    await renderApp()

    expect(screen.getByRole('combobox', { name: 'Front rim' })).toHaveValue('29')
    expect(screen.getByRole('combobox', { name: 'Rear rim' })).toHaveValue('29')
  })

  it('slackening the head angle with the slider lengthens trail and wheelbase live', async () => {
    await renderApp()
    const trail = mmValue('Trail')
    const wheelbase = mmValue('Wheelbase')

    fireEvent.change(screen.getByRole('slider', { name: 'Head angle' }), {
      target: { value: '63.5' },
    })

    expect(mmValue('Trail')).toBeGreaterThan(trail)
    expect(mmValue('Wheelbase')).toBeGreaterThan(wheelbase)
    expect(screen.getByRole('spinbutton', { name: 'Head angle' })).toHaveValue(63.5)
    expect(derivedValue('Head angle')).toHaveTextContent('63.5°')
  })

  it('steepening the head angle with the number field shortens trail and wheelbase', async () => {
    const user = userEvent.setup()
    await renderApp()
    const trail = mmValue('Trail')
    const wheelbase = mmValue('Wheelbase')
    const field = screen.getByRole('spinbutton', { name: 'Head angle' })

    await user.clear(field)
    await user.type(field, '66{Enter}')

    expect(mmValue('Trail')).toBeLessThan(trail)
    expect(mmValue('Wheelbase')).toBeLessThan(wheelbase)
    expect(screen.getByRole('slider', { name: 'Head angle' })).toHaveValue('66')
  })

  it('clamps typed values to the field range and step', async () => {
    const user = userEvent.setup()
    await renderApp()
    const headAngle = screen.getByRole('spinbutton', { name: 'Head angle' })
    const headTube = screen.getByRole('spinbutton', { name: 'Head tube' })

    await user.clear(headAngle)
    await user.type(headAngle, '80{Enter}')
    await user.clear(headTube)
    await user.type(headTube, '111.6')
    await user.tab()

    expect(headAngle).toHaveValue(75)
    expect(derivedValue('Head angle')).toHaveTextContent('75.0°')
    expect(headTube).toHaveValue(112)
    expect(screen.getByRole('slider', { name: 'Head tube' })).toHaveValue('112')
  })

  it('rounds head angle to 0.1° steps', async () => {
    const user = userEvent.setup()
    await renderApp()
    const headAngle = screen.getByRole('spinbutton', { name: 'Head angle' })

    await user.clear(headAngle)
    await user.type(headAngle, '65.26{Enter}')

    expect(headAngle).toHaveValue(65.3)
  })

  it('reverts an emptied number field to the current value', async () => {
    const user = userEvent.setup()
    await renderApp()
    const reach = screen.getByRole('spinbutton', { name: 'Reach' })

    await user.clear(reach)
    await user.tab()

    expect(reach).toHaveValue(470)
  })

  it('a 27.5" rear wheel (mullet) slackens the effective head angle', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.selectOptions(screen.getByRole('combobox', { name: 'Rear rim' }), '27.5')

    // Rear axle drops 19 mm over a ~1.24 m wheelbase: ~0.9° of pitch.
    expect(derivedValue('Head angle')).toHaveTextContent(/64\.5°\s*\(effective 63\.6°\)/)
  })
})

describe('App shell', () => {
  it('renders a controls sidebar and a canvas region', async () => {
    await renderApp()

    expect(screen.getByRole('complementary', { name: /bike controls/i })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: /bike drawing/i })).toBeInTheDocument()
  })

  it('shows the app title', async () => {
    await renderApp()

    expect(
      screen.getByRole('heading', { level: 1, name: /bike geometry sim/i }),
    ).toBeInTheDocument()
  })
})

describe('Library picker', () => {
  it('opens on Generic → Trail → M in its default configuration', async () => {
    const fetchMock = stubLibrary()
    await renderApp()

    expect(fetchMock).toHaveBeenCalledWith('/bikes/index.json')
    expect(fetchMock).toHaveBeenCalledWith('/bikes/generic/trail/M.json')
    expect(picker('Brand')).toHaveValue('Generic')
    expect(screen.getByRole('option', { name: 'Trail', selected: true })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'M', selected: true })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Standard', selected: true })).toBeInTheDocument()
  })

  it('offers only the chosen brand’s models and the chosen model’s sizes', async () => {
    const user = userEvent.setup()
    await renderApp()

    expect(optionLabels(picker('Brand'))).toEqual(['Acme', 'Generic'])
    expect(optionLabels(picker('Model'))).toEqual(['Hardtail', 'Trail', 'XC'])
    expect(optionLabels(picker('Size'))).toEqual(['M'])

    await user.selectOptions(picker('Brand'), 'Acme')

    await waitForInput('Reach', 430)
    expect(optionLabels(picker('Model'))).toEqual(['Ridge 2025'])
    expect(optionLabels(picker('Size'))).toEqual(['S', 'L'])
    expect(optionLabels(picker('Configuration'))).toEqual(['High', 'Low'])
  })

  it('choosing a brand loads its first model and size in the default configuration', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.selectOptions(picker('Brand'), 'Acme')

    await waitForInput('Reach', 430)
    expect(screen.getByRole('option', { name: 'S', selected: true })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Low', selected: true })).toBeInTheDocument()
    expect(inputValue('Head angle')).toBe(64)
    expect(inputValue('BB drop')).toBe(35)
  })

  it('choosing a model, size and configuration loads that bike’s values', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.selectOptions(picker('Model'), 'XC')
    await waitForInput('Reach', 450)
    expect(inputValue('Head angle')).toBe(67)

    await user.selectOptions(picker('Brand'), 'Acme')
    await waitForInput('Reach', 430)
    await user.selectOptions(picker('Size'), 'L')
    await waitForInput('Reach', 495)

    await user.selectOptions(picker('Configuration'), 'High')
    expect(inputValue('Reach')).toBe(500)
    expect(inputValue('Head angle')).toBe(64.5)
    expect(inputValue('BB drop')).toBe(28)
  })

  it('reopens on the last library bike and configuration after a reload', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App />)
    await screen.findByRole('slider', { name: 'Stack' })
    await user.selectOptions(picker('Brand'), 'Acme')
    await waitForInput('Reach', 430)
    await user.selectOptions(picker('Size'), 'L')
    await waitForInput('Reach', 495)
    await user.selectOptions(picker('Configuration'), 'High')
    unmount()

    const fetchMock = stubLibrary()
    await renderApp()
    expect(fetchMock).toHaveBeenCalledWith('/bikes/acme/ridge-2025/L.json')
    expect(fetchMock).not.toHaveBeenCalledWith('/bikes/generic/trail/M.json')
    await waitForInput('Reach', 500)
    expect(picker('Brand')).toHaveValue('Acme')
    expect(screen.getByRole('option', { name: 'L', selected: true })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'High', selected: true })).toBeInTheDocument()
  })

  it('restores flip chips and rider settings after a reload', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App />)
    await screen.findByRole('slider', { name: 'Stack' })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Shock mount' }), 'Low')
    const weight = screen.getByRole('spinbutton', { name: 'Rider weight' })
    await user.clear(weight)
    await user.type(weight, '95{Enter}')
    unmount()

    await renderApp()
    expect(screen.getByRole('combobox', { name: 'Shock mount' })).toHaveValue('low')
    expect(inputValue('Rider weight')).toBe(95)
  })

  it('opens on the default bike when the saved session is unreadable', async () => {
    localStorage.setItem('bike-geometry-sim:session', '{ not json')
    await renderApp()

    expect(picker('Brand')).toHaveValue('Generic')
    expect(inputValue('Reach')).toBe(470)
  })

  it('updates the derived panel for the chosen bike', async () => {
    const user = userEvent.setup()
    await renderApp()
    const wheelbase = mmValue('Wheelbase')

    await user.selectOptions(picker('Brand'), 'Acme')
    await waitForInput('Reach', 430)
    await user.selectOptions(picker('Size'), 'L')
    await waitForInput('Reach', 495)

    expect(mmValue('Wheelbase')).toBeGreaterThan(wheelbase)
  })
})

describe('Working copy', () => {
  it('shows "Modified" after an edit, and reset restores the library values', async () => {
    const user = userEvent.setup()
    await renderApp()
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /reset to selected/i })).toBeDisabled()

    fireEvent.change(screen.getByRole('slider', { name: 'Reach' }), { target: { value: '500' } })

    expect(screen.getByText('Modified')).toBeInTheDocument()
    expect(derivedValue('Wheelbase')).not.toHaveTextContent('1237 mm')

    await user.click(screen.getByRole('button', { name: /reset to selected/i }))

    expect(inputValue('Reach')).toBe(470)
    expect(derivedValue('Wheelbase')).toHaveTextContent('1237 mm')
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
  })

  it('editing a value back to the library value clears "Modified"', async () => {
    await renderApp()
    const slider = screen.getByRole('slider', { name: 'Reach' })

    fireEvent.change(slider, { target: { value: '500' } })
    fireEvent.change(slider, { target: { value: '470' } })

    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
  })

  it('choosing a configuration replaces the edited working copy', async () => {
    const user = userEvent.setup()
    await renderApp()
    await user.selectOptions(picker('Brand'), 'Acme')
    await waitForInput('Reach', 430)

    fireEvent.change(screen.getByRole('slider', { name: 'Reach' }), { target: { value: '460' } })
    await user.selectOptions(picker('Configuration'), 'High')

    expect(inputValue('Head angle')).toBe(64.5)
    expect(inputValue('Reach')).toBe(430)
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
  })
})

function forkReadout() {
  return within(screen.getByRole('region', { name: /bike drawing/i })).queryByText(/^Fork travel/)
}

describe('Fork travel', () => {
  async function renderHardtail() {
    const user = userEvent.setup()
    await renderApp()
    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    return user
  }

  function compressFork(mm: number) {
    fireEvent.change(screen.getByRole('slider', { name: 'Front travel' }), {
      target: { value: String(mm) },
    })
  }

  it('a hardtail shows a Front travel slider from 0 to the fork travel, and a readout', async () => {
    await renderHardtail()

    const slider = screen.getByRole('slider', { name: 'Front travel' })
    expect(slider).toHaveValue('0')
    expect(slider).toHaveAttribute('min', '0')
    expect(slider).toHaveAttribute('max', '130')
    expect(forkReadout()).toHaveTextContent('Fork travel 0 / 130 mm')
  })

  it('compressing the fork steepens the head angle and lowers BB height and trail', async () => {
    await renderHardtail()
    const bbHeight = mmValue('BB height')
    const trail = mmValue('Trail')
    expect(derivedValue('Head angle')).not.toHaveTextContent(/effective/i)

    compressFork(65)

    expect(forkReadout()).toHaveTextContent('Fork travel 65 / 130 mm')
    expect(mmValue('BB height')).toBeLessThan(bbHeight)
    expect(mmValue('Trail')).toBeLessThan(trail)
    const headAngle = derivedValue('Head angle')?.textContent ?? ''
    expect(Number(/effective ([\d.]+)°/.exec(headAngle)?.[1])).toBeGreaterThan(65)
  })

  it('front travel is session state: not Modified, and back to 0 when a bike loads', async () => {
    const user = await renderHardtail()

    compressFork(40)
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()

    await user.selectOptions(picker('Model'), 'Trail')
    await waitForInput('Reach', 470)
    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)

    expect(screen.getByRole('slider', { name: 'Front travel' })).toHaveValue('0')
    expect(forkReadout()).toHaveTextContent('Fork travel 0 / 130 mm')
  })

  it('Reset to selected keeps the front travel', async () => {
    const user = await renderHardtail()
    compressFork(40)
    fireEvent.change(screen.getByRole('slider', { name: 'Reach' }), { target: { value: '480' } })

    await user.click(screen.getByRole('button', { name: /reset to selected/i }))

    expect(inputValue('Reach')).toBe(460)
    expect(forkReadout()).toHaveTextContent('Fork travel 40 / 130 mm')
  })

  it('a rigid bike shows no travel slider and no readout', async () => {
    const user = userEvent.setup()
    await renderApp()
    await user.selectOptions(picker('Model'), 'XC')
    await waitForInput('Reach', 450)

    expect(screen.queryByRole('slider', { name: 'Front travel' })).not.toBeInTheDocument()
    expect(screen.queryByRole('slider', { name: 'Rear travel' })).not.toBeInTheDocument()
    expect(forkReadout()).not.toBeInTheDocument()
    expect(readout(/^Rear wheel travel/)).not.toBeInTheDocument()
    expect(readout(/^Shock stroke/)).not.toBeInTheDocument()
  })

  it('a hardtail shows no Rear travel slider', async () => {
    await renderHardtail()

    expect(screen.queryByRole('slider', { name: 'Rear travel' })).not.toBeInTheDocument()
    expect(readout(/^Rear wheel travel/)).not.toBeInTheDocument()
  })
})

function readout(text: RegExp) {
  return within(screen.getByRole('region', { name: /bike drawing/i })).queryByText(text)
}

describe('Rear travel', () => {
  function compressRear(mm: number) {
    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: String(mm) },
    })
  }

  it('the trail bike shows a Rear travel slider over the shock stroke, and both readouts', async () => {
    await renderApp()

    const slider = screen.getByRole('slider', { name: 'Rear travel' })
    expect(slider).toHaveValue('0')
    expect(slider).toHaveAttribute('min', '0')
    expect(slider).toHaveAttribute('max', '55')
    expect(readout(/^Shock stroke/)).toHaveTextContent('Shock stroke 0 / 55 mm')
    expect(readout(/^Rear wheel travel/)).toHaveTextContent(/^Rear wheel travel 0 mm \/ \d+ mm$/)
  })

  it('at full stroke the readouts show the total wheel travel', async () => {
    await renderApp()

    compressRear(55)

    expect(readout(/^Shock stroke/)).toHaveTextContent('Shock stroke 55 / 55 mm')
    const text = readout(/^Rear wheel travel/)?.textContent ?? ''
    const [, travel, total] = /^Rear wheel travel (\d+) mm \/ (\d+) mm$/.exec(text) ?? []
    expect(travel).toBe(total)
    // The seed's Horst 4-bar is a ~140 mm trail bike (seed table, ±5 mm).
    expect(Number(total)).toBeGreaterThanOrEqual(135)
    expect(Number(total)).toBeLessThanOrEqual(145)
  })

  it('compressing the rear lowers BB height, slackens HA and changes the wheelbase', async () => {
    const user = userEvent.setup()
    await renderApp()
    await user.click(screen.getByRole('checkbox', { name: 'Link travel' }))
    const bbHeight = mmValue('BB height')
    const wheelbase = mmValue('Wheelbase')
    expect(derivedValue('Head angle')).not.toHaveTextContent(/effective/i)

    compressRear(30)

    expect(mmValue('BB height')).toBeLessThan(bbHeight)
    expect(mmValue('Wheelbase')).not.toBe(wheelbase)
    // The rear sinks with the front at top-out: the bike pitches back.
    const headAngle = derivedValue('Head angle')?.textContent ?? ''
    expect(Number(/effective ([\d.]+)°/.exec(headAngle)?.[1])).toBeLessThan(64.5)
  })

  it('rear travel is session state: not Modified, kept by Reset, zeroed when a bike loads', async () => {
    const user = userEvent.setup()
    await renderApp()

    compressRear(20)
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()

    fireEvent.change(screen.getByRole('slider', { name: 'Reach' }), { target: { value: '480' } })
    await user.click(screen.getByRole('button', { name: /reset to selected/i }))
    expect(readout(/^Shock stroke/)).toHaveTextContent('Shock stroke 20 / 55 mm')

    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    await user.selectOptions(picker('Model'), 'Trail')
    await waitForInput('Reach', 470)
    expect(readout(/^Shock stroke/)).toHaveTextContent('Shock stroke 0 / 55 mm')
  })
})

function sliderValue(name: string) {
  return Number((screen.getByRole('slider', { name }) as HTMLInputElement).value)
}

/** Rear wheel travel as a fraction of the total, from the canvas readout. */
function rearWheelFraction() {
  const text = readout(/^Rear wheel travel/)?.textContent ?? ''
  const [, travel, total] = /^Rear wheel travel (\d+) mm \/ (\d+) mm$/.exec(text) ?? []
  return Number(travel) / Number(total)
}

describe('Link travel', () => {
  it('is on by default, and moving the rear sets the front to the same % of wheel travel', async () => {
    await renderApp()
    expect(screen.getByRole('checkbox', { name: 'Link travel' })).toBeChecked()

    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '55' },
    })
    expect(sliderValue('Front travel')).toBe(150)

    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '20' },
    })
    // Front % of fork travel matches rear % of total wheel travel (not of stroke).
    expect(inputValue('Front travel') / 150).toBeCloseTo(rearWheelFraction(), 1)
  })

  it('moving the front sets the rear to the same % of its total wheel travel', async () => {
    await renderApp()

    fireEvent.change(screen.getByRole('slider', { name: 'Front travel' }), {
      target: { value: '75' },
    })

    expect(rearWheelFraction()).toBeCloseTo(0.5, 2)
    expect(sliderValue('Rear travel')).toBeGreaterThan(0)
  })

  it('with the link off, the sliders move independently', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.click(screen.getByRole('checkbox', { name: 'Link travel' }))
    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '30' },
    })
    fireEvent.change(screen.getByRole('slider', { name: 'Front travel' }), {
      target: { value: '10' },
    })

    expect(sliderValue('Rear travel')).toBe(30)
    expect(sliderValue('Front travel')).toBe(10)
  })

  it('is rider state: it stays off across a bike switch', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.click(screen.getByRole('checkbox', { name: 'Link travel' }))
    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    await user.selectOptions(picker('Model'), 'Trail')
    await waitForInput('Reach', 470)

    expect(screen.getByRole('checkbox', { name: 'Link travel' })).not.toBeChecked()
  })
})

describe('Play', () => {
  /** Fakes animation frames only, after loading, so the library fetches still resolve. */
  async function renderPlaying() {
    const user = userEvent.setup()
    await renderApp()
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    return user
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  function advance(ms: number) {
    act(() => vi.advanceTimersByTime(ms))
  }

  it('sweeps both ends from top-out to full travel and back over 3 s', async () => {
    await renderPlaying()
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()

    advance(750)
    expect(sliderValue('Front travel')).toBeCloseTo(75, -1)
    expect(rearWheelFraction()).toBeCloseTo(0.5, 1)

    // Frames land every ~16 ms, so allow a frame's worth of travel.
    advance(750)
    expect(sliderValue('Front travel')).toBeGreaterThan(147)
    expect(sliderValue('Rear travel')).toBeGreaterThan(54)

    advance(1500)
    expect(sliderValue('Front travel')).toBeLessThan(5)
    expect(sliderValue('Rear travel')).toBeLessThan(2)

    // It loops.
    advance(750)
    expect(sliderValue('Front travel')).toBeGreaterThan(50)
  })

  it('Pause holds the position', async () => {
    await renderPlaying()
    advance(600)
    const front = sliderValue('Front travel')
    expect(front).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    advance(600)

    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(sliderValue('Front travel')).toBe(front)
  })

  it('touching a slider stops playback', async () => {
    await renderPlaying()
    advance(600)

    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '10' },
    })
    const front = sliderValue('Front travel')
    advance(600)

    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(sliderValue('Rear travel')).toBe(10)
    expect(sliderValue('Front travel')).toBe(front)
  })

  it('animates the fork alone on a hardtail, and is hidden on a rigid bike', async () => {
    const user = userEvent.setup()
    await renderApp()
    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    expect(screen.queryByRole('checkbox', { name: 'Link travel' })).not.toBeInTheDocument()

    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    advance(1500)
    expect(sliderValue('Front travel')).toBeGreaterThan(127)
    vi.useRealTimers()

    await user.selectOptions(picker('Model'), 'XC')
    await waitForInput('Reach', 450)
    expect(screen.queryByRole('button', { name: /play|pause/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Link travel' })).not.toBeInTheDocument()
  })
})

describe('Charts', () => {
  function chart(name: string) {
    return screen.queryByRole('figure', { name })
  }

  /** The marker line's x position, in the chart's SVG units. */
  function markerX(name: string) {
    const marker = within(chart(name)!).getByRole('img', { name: /current travel/i })
    return Number(marker.querySelector('line')?.getAttribute('x1'))
  }

  it('the trail bike shows leverage ratio and wheel-travel-vs-stroke charts with axis titles', async () => {
    await renderApp()

    const leverage = chart('Leverage ratio')!
    expect(within(leverage).getByText('Rear wheel travel (mm)')).toBeInTheDocument()
    expect(within(leverage).getByText('Leverage ratio (wheel / shock)')).toBeInTheDocument()
    const travel = chart('Rear wheel travel vs shock stroke')!
    expect(within(travel).getByText('Shock stroke (mm)')).toBeInTheDocument()
    expect(within(travel).getByText('Rear wheel travel (mm)')).toBeInTheDocument()
  })

  it('each chart’s current-travel marker follows the rear slider', async () => {
    await renderApp()
    const leverage = markerX('Leverage ratio')
    const travel = markerX('Rear wheel travel vs shock stroke')

    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '30' },
    })

    expect(markerX('Leverage ratio')).toBeGreaterThan(leverage)
    expect(markerX('Rear wheel travel vs shock stroke')).toBeGreaterThan(travel)
    expect(
      within(chart('Rear wheel travel vs shock stroke')!).getByRole('img', {
        name: 'Current travel: shock stroke 30 mm',
      }),
    ).toBeInTheDocument()
  })

  it('hardtails show no linkage charts, and rigid bikes no chart panel', async () => {
    const user = userEvent.setup()
    await renderApp()
    expect(screen.getByRole('region', { name: 'Suspension charts' })).toBeInTheDocument()

    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    expect(chart('Leverage ratio')).not.toBeInTheDocument()
    expect(chart('Rear wheel travel vs shock stroke')).not.toBeInTheDocument()

    await user.selectOptions(picker('Model'), 'XC')
    await waitForInput('Reach', 450)
    expect(screen.queryByRole('region', { name: 'Suspension charts' })).not.toBeInTheDocument()
    expect(screen.queryByRole('figure')).not.toBeInTheDocument()
  })
})

describe('Sag', () => {
  function sagPanel() {
    return screen.queryByRole('region', { name: 'Sag' })
  }

  it('the trail bike shows rear sag as %, stroke mm, wheel-travel mm and %', async () => {
    await renderApp()

    const panel = sagPanel()!
    expect(inputValue('Rear sag')).toBe(30)
    expect(inputValue('Front sag')).toBe(20)
    const rear = within(panel).getByText(/^Rear sag at/).textContent ?? ''
    const [, stroke, wheel, wheelPercent] =
      /^Rear sag at 30%: ([\d.]+) mm stroke, (\d+) mm wheel travel \((\d+)%\)$/.exec(rear) ?? []
    expect(stroke).toBe('16.5')
    // The wheel travel the canvas reads with the rear slider at 16.5 mm of stroke.
    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '16.5' },
    })
    const [, atSag, total] = /^Rear wheel travel (\d+) mm \/ (\d+) mm$/.exec(
      readout(/^Rear wheel travel/)?.textContent ?? '',
    )!
    expect(Math.abs(Number(wheel) - Number(atSag))).toBeLessThanOrEqual(1)
    expect(Math.abs(Number(wheelPercent) - (Number(atSag) / Number(total)) * 100)).toBeLessThan(1.5)
    expect(within(panel).getByText(/^Front sag at/)).toHaveTextContent(
      'Front sag at 20%: 30 mm fork travel',
    )
  })

  it('pressing Sag moves the rear to 30% of stroke and the front to 20% of fork travel', async () => {
    const user = userEvent.setup()
    await renderApp()
    const bbHeight = mmValue('BB height')

    await user.click(screen.getByRole('button', { name: 'Sag' }))

    expect(sliderValue('Rear travel')).toBe(16.5)
    expect(sliderValue('Front travel')).toBe(30)
    expect(mmValue('BB height')).toBeLessThan(bbHeight)
  })

  it('Sag uses edited targets', async () => {
    const user = userEvent.setup()
    await renderApp()

    fireEvent.change(screen.getByRole('slider', { name: 'Rear sag' }), {
      target: { value: '20' },
    })
    fireEvent.change(screen.getByRole('slider', { name: 'Front sag' }), {
      target: { value: '15' },
    })
    await user.click(screen.getByRole('button', { name: 'Sag' }))

    expect(sliderValue('Rear travel')).toBe(11)
    expect(sliderValue('Front travel')).toBe(22.5)
  })

  it('a hardtail shows only the front sag; a rigid bike shows none', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    expect(screen.queryByRole('slider', { name: 'Rear sag' })).not.toBeInTheDocument()
    expect(within(sagPanel()!).queryByText(/^Rear sag at/)).not.toBeInTheDocument()
    expect(within(sagPanel()!).getByText(/^Front sag at/)).toHaveTextContent(
      'Front sag at 20%: 26 mm fork travel',
    )
    await user.click(screen.getByRole('button', { name: 'Sag' }))
    expect(sliderValue('Front travel')).toBe(26)

    await user.selectOptions(picker('Model'), 'XC')
    await waitForInput('Reach', 450)
    expect(sagPanel()).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sag' })).not.toBeInTheDocument()
  })

  it('sag targets are rider state: kept across a bike switch', async () => {
    const user = userEvent.setup()
    await renderApp()

    fireEvent.change(screen.getByRole('slider', { name: 'Rear sag' }), {
      target: { value: '25' },
    })
    fireEvent.change(screen.getByRole('slider', { name: 'Front sag' }), {
      target: { value: '15' },
    })
    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    expect(inputValue('Front sag')).toBe(15)
    await user.selectOptions(picker('Model'), 'Trail')
    await waitForInput('Reach', 470)

    expect(inputValue('Rear sag')).toBe(25)
    expect(inputValue('Front sag')).toBe(15)
  })
})

describe('Springs', () => {
  function springsPanel() {
    return screen.queryByRole('region', { name: 'Springs' })
  }

  /** The "Recommended: X lb/in (nearest standard Y lb/in)" line for one end. */
  function recommended(end: 'Shock' | 'Fork') {
    const group = screen.getByRole('group', { name: `${end} spring` })
    const text = within(group).getByText(/^Recommended/).textContent ?? ''
    const [, exact, standard] =
      /^Recommended: (\d+) lb\/in \(nearest standard (\d+) lb\/in\)$/.exec(text) ?? []
    return { exact: Number(exact), standard: Number(standard) }
  }

  function actualSag(end: 'Shock' | 'Fork') {
    const group = screen.getByRole('group', { name: `${end} spring` })
    return within(group).getByText(/^Actual sag/).textContent
  }

  async function typeInto(name: string, value: string) {
    const user = userEvent.setup()
    const field = screen.getByRole('spinbutton', { name })
    await user.clear(field)
    await user.type(field, `${value}{Enter}`)
  }

  function chart(name: string) {
    return screen.queryByRole('figure', { name })
  }

  it('recommends coil rates for an 80 kg rider at 60% rear, from the targets', async () => {
    await renderApp()

    expect(inputValue('Rider weight')).toBe(80)
    expect(inputValue('Rear bias')).toBe(60)
    // Fork: 80 × 9.81 × 0.4 = 313.92 N over 20% of 150 mm = 30 mm → 10.464 N/mm = 59.75 lb/in.
    expect(recommended('Fork')).toEqual({ exact: 60, standard: 50 })
    expect(actualSag('Fork')).toBe('Actual sag: 20%, 30 mm fork travel')
    // Shock: a plausible rate, with the nearest standard a 25 lb/in step within 12.5 lb/in.
    const shock = recommended('Shock')
    expect(shock.exact).toBeGreaterThan(250)
    expect(shock.exact).toBeLessThan(700)
    expect(shock.standard % 25).toBe(0)
    expect(Math.abs(shock.standard - shock.exact)).toBeLessThanOrEqual(13)
    expect(actualSag('Shock')).toBe('Actual sag: 30%, 16.5 mm stroke')
    // Without an override, the rate in use is the recommended one.
    expect(inputValue('Shock spring rate')).toBe(shock.exact)
    expect(inputValue('Fork spring rate')).toBe(60)
  })

  it('a heavier rider or a different bias changes the recommended rates', async () => {
    await renderApp()
    const shock = recommended('Shock').exact

    await typeInto('Rider weight', '100')
    // Fork: 100 × 9.81 × 0.4 / 30 mm = 13.08 N/mm = 74.69 lb/in.
    expect(recommended('Fork')).toEqual({ exact: 75, standard: 75 })
    expect(recommended('Shock').exact).toBeGreaterThan(shock)

    await typeInto('Rear bias', '50')
    // Fork: 100 × 9.81 × 0.5 / 30 mm = 16.35 N/mm = 93.36 lb/in.
    expect(recommended('Fork')).toEqual({ exact: 93, standard: 100 })
  })

  it('an override changes the actual sag, and "Use recommended" restores it', async () => {
    const user = userEvent.setup()
    await renderApp()

    // 50 lb/in = 8.75635 N/mm: 313.92 N / 8.75635 = 35.85 mm = 23.9% of 150 mm.
    await typeInto('Fork spring rate', '50')
    expect(actualSag('Fork')).toBe('Actual sag: 23.9%, 35.9 mm fork travel')
    // A softer shock spring sags further.
    const shock = recommended('Shock').exact
    await typeInto('Shock spring rate', String(shock - 100))
    const [, percent] = /^Actual sag: ([\d.]+)%/.exec(actualSag('Shock') ?? '')!
    expect(Number(percent)).toBeGreaterThan(30)
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Use recommended fork rate' }))
    expect(actualSag('Fork')).toBe('Actual sag: 20%, 30 mm fork travel')
    expect(inputValue('Fork spring rate')).toBe(60)
  })

  it('a spring too soft for the rider bottoms out', async () => {
    await renderApp()

    await typeInto('Fork spring rate', '10')
    expect(actualSag('Fork')).toBe('Actual sag: bottoms out, 150 mm fork travel')
  })

  it('the Sag preset and the sag display follow the actual sag', async () => {
    const user = userEvent.setup()
    await renderApp()

    await typeInto('Fork spring rate', '50')
    const shock = recommended('Shock').exact
    await typeInto('Shock spring rate', String(shock - 100))
    await user.click(screen.getByRole('button', { name: 'Sag' }))

    expect(sliderValue('Front travel')).toBe(35.9)
    expect(sliderValue('Rear travel')).toBeGreaterThan(16.5)
    expect(screen.getByText(/^Front sag at/)).toHaveTextContent(
      'Front sag at 23.9%: 35.9 mm fork travel',
    )
  })

  it('shows rear wheel and fork force charts, each with a load line and a sag marker', async () => {
    await renderApp()

    const rear = chart('Rear wheel force')!
    expect(within(rear).getByText('Rear wheel travel (mm)')).toBeInTheDocument()
    expect(within(rear).getByText('Rear wheel force (N)')).toBeInTheDocument()
    expect(within(rear).getByRole('img', { name: 'Wheel load 471 N' })).toBeInTheDocument()
    expect(within(rear).getByRole('img', { name: /^Sag: rear wheel travel \d+ mm$/ })).toBeVisible()
    expect(within(rear).getByRole('img', { name: /current travel/i })).toBeInTheDocument()

    const fork = chart('Fork force')!
    expect(within(fork).getByText('Fork travel (mm)')).toBeInTheDocument()
    expect(within(fork).getByText('Fork force (N)')).toBeInTheDocument()
    expect(within(fork).getByRole('img', { name: 'Wheel load 314 N' })).toBeInTheDocument()
    expect(within(fork).getByRole('img', { name: 'Sag: fork travel 30 mm' })).toBeInTheDocument()
    expect(within(fork).getByRole('img', { name: /current travel/i })).toBeInTheDocument()
  })

  it('a hardtail shows only the fork spring and the fork force chart; a rigid bike neither', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    expect(screen.queryByRole('group', { name: 'Shock spring' })).not.toBeInTheDocument()
    // 313.92 N over 20% of 130 mm = 26 mm → 12.074 N/mm = 68.94 lb/in.
    expect(recommended('Fork')).toEqual({ exact: 69, standard: 75 })
    expect(chart('Fork force')).toBeInTheDocument()
    expect(chart('Rear wheel force')).not.toBeInTheDocument()
    expect(chart('Leverage ratio')).not.toBeInTheDocument()

    await user.selectOptions(picker('Model'), 'XC')
    await waitForInput('Reach', 450)
    expect(springsPanel()).not.toBeInTheDocument()
    expect(screen.queryByRole('figure')).not.toBeInTheDocument()
  })

  it('rider weight and bias are rider state; overrides are per-bike session state', async () => {
    const user = userEvent.setup()
    await renderApp()

    await typeInto('Rider weight', '90')
    await typeInto('Rear bias', '65')
    await typeInto('Fork spring rate', '55')
    await user.click(screen.getByRole('button', { name: /reset to selected/i }))
    expect(inputValue('Fork spring rate')).toBe(55)

    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    expect(inputValue('Rider weight')).toBe(90)
    expect(inputValue('Rear bias')).toBe(65)
    // 90 × 9.81 × 0.35 / 26 mm = 11.885 N/mm = 67.87 lb/in: the override is gone.
    expect(inputValue('Fork spring rate')).toBe(68)
  })
})

describe('Air springs', () => {
  function group(end: 'Shock' | 'Fork') {
    return screen.getByRole('group', { name: `${end} spring` })
  }

  /** The "Recommended: X psi" pressure for one end. */
  function recommendedPsi(end: 'Shock' | 'Fork') {
    const text = within(group(end)).getByText(/^Recommended/).textContent ?? ''
    return Number(/^Recommended: (\d+) psi \(approximate\)$/.exec(text)?.[1])
  }

  function actualSag(end: 'Shock' | 'Fork') {
    return within(group(end)).getByText(/^Actual sag/).textContent
  }

  async function typeInto(name: string, value: string) {
    const user = userEvent.setup()
    const field = screen.getByRole('spinbutton', { name })
    await user.clear(field)
    await user.type(field, `${value}{Enter}`)
  }

  async function switchTo(end: 'Shock' | 'Fork', type: 'Air' | 'Coil') {
    const user = userEvent.setup()
    await user.selectOptions(screen.getByRole('combobox', { name: `${end} spring type` }), type)
  }

  function forceCurve() {
    const figure = screen.getByRole('figure', { name: 'Rear wheel force' })
    return [...figure.querySelectorAll('[data-series] path')].map((p) => p.getAttribute('d'))
  }

  it('defaults to coil; switching the shock to air recommends a psi that sags to the target', async () => {
    await renderApp()
    expect(screen.getByRole('combobox', { name: 'Shock spring type' })).toHaveValue('coil')

    await switchTo('Shock', 'Air')
    const psi = recommendedPsi('Shock')
    expect(psi).toBeGreaterThanOrEqual(100)
    expect(psi).toBeLessThanOrEqual(350)
    expect(inputValue('Shock air pressure')).toBe(psi)
    expect(inputValue('Shock spacers')).toBe(0)
    expect(actualSag('Shock')).toBe('Actual sag: 30%, 16.5 mm stroke')
    expect(screen.queryByRole('spinbutton', { name: 'Shock spring rate' })).not.toBeInTheDocument()
  })

  it('the spring type and spacers are file-backed: Modified, and Reset restores them', async () => {
    const user = userEvent.setup()
    await renderApp()

    await switchTo('Shock', 'Air')
    expect(screen.getByText('Modified')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /reset to selected/i }))
    expect(screen.getByRole('combobox', { name: 'Shock spring type' })).toHaveValue('coil')
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()

    // Back to coil is the file's spring again.
    await switchTo('Fork', 'Air')
    await switchTo('Fork', 'Coil')
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
  })

  it('adding a spacer changes the force chart; the recommendation still hits the target', async () => {
    await renderApp()
    await switchTo('Shock', 'Air')
    const before = forceCurve()
    const psi = recommendedPsi('Shock')

    await typeInto('Shock spacers', '3')
    expect(inputValue('Shock spacers')).toBe(3)
    expect(forceCurve()).not.toEqual(before)
    // A smaller chamber ramps up sooner, so it needs less pressure for the same sag.
    expect(recommendedPsi('Shock')).toBeLessThan(psi)
    expect(actualSag('Shock')).toBe('Actual sag: 30%, 16.5 mm stroke')

    await typeInto('Shock spacers', '9')
    expect(inputValue('Shock spacers')).toBe(6)
  })

  it('a pressure override changes the actual sag, and "Use recommended" restores it', async () => {
    const user = userEvent.setup()
    await renderApp()
    await switchTo('Shock', 'Air')
    const psi = recommendedPsi('Shock')

    await typeInto('Shock air pressure', String(psi - 40))
    const [, percent] = /^Actual sag: ([\d.]+)%/.exec(actualSag('Shock') ?? '')!
    expect(Number(percent)).toBeGreaterThan(30)

    await user.click(screen.getByRole('button', { name: 'Use recommended shock pressure' }))
    expect(actualSag('Shock')).toBe('Actual sag: 30%, 16.5 mm stroke')
    expect(inputValue('Shock air pressure')).toBe(psi)
  })

  it('an air fork recommends a plausible psi and plots its force', async () => {
    await renderApp()
    await switchTo('Fork', 'Air')

    const psi = recommendedPsi('Fork')
    expect(psi).toBeGreaterThanOrEqual(50)
    expect(psi).toBeLessThanOrEqual(150)
    expect(actualSag('Fork')).toBe('Actual sag: 20%, 30 mm fork travel')
    const fork = screen.getByRole('figure', { name: 'Fork force' })
    expect(within(fork).getByRole('img', { name: 'Sag: fork travel 30 mm' })).toBeInTheDocument()
  })
})

describe('Flip chips', () => {
  function chip(name: string) {
    return screen.queryByRole('combobox', { name })
  }

  function totalRearTravel() {
    const text = readout(/^Rear wheel travel/)?.textContent ?? ''
    return Number(/\/ (\d+) mm$/.exec(text)?.[1])
  }

  it('the trail bike has a Shock mount chip, at its default High position', async () => {
    await renderApp()

    const shockMount = chip('Shock mount')!
    expect(shockMount).toHaveValue('high')
    expect(optionLabels(shockMount)).toEqual(['High', 'Low'])
  })

  it('flipping the chip slackens the head angle and lowers the BB', async () => {
    const user = userEvent.setup()
    await renderApp()
    const bbHeight = mmValue('BB height')
    expect(derivedValue('Head angle')).not.toHaveTextContent(/effective/i)

    await user.selectOptions(chip('Shock mount')!, 'Low')

    expect(mmValue('BB height')).toBeLessThan(bbHeight - 3)
    const headAngle = derivedValue('Head angle')?.textContent ?? ''
    expect(Number(/effective ([\d.]+)°/.exec(headAngle)?.[1])).toBeLessThan(64.3)

    await user.selectOptions(chip('Shock mount')!, 'High')
    expect(mmValue('BB height')).toBe(bbHeight)
  })

  it('flipping the chip re-derives the total wheel travel and the charts', async () => {
    const user = userEvent.setup()
    await renderApp()
    const total = totalRearTravel()
    const leverage = screen.getByRole('figure', { name: 'Leverage ratio' }).innerHTML

    await user.selectOptions(chip('Shock mount')!, 'Low')

    expect(totalRearTravel()).toBeLessThan(total)
    expect(screen.getByRole('figure', { name: 'Leverage ratio' }).innerHTML).not.toBe(leverage)
  })

  it('chips are session state: not Modified, kept by Reset, back to default when a bike loads', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.selectOptions(chip('Shock mount')!, 'Low')
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()

    fireEvent.change(screen.getByRole('slider', { name: 'Reach' }), { target: { value: '480' } })
    await user.click(screen.getByRole('button', { name: /reset to selected/i }))
    expect(chip('Shock mount')).toHaveValue('low')

    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    expect(chip('Shock mount')).not.toBeInTheDocument()
    await user.selectOptions(picker('Model'), 'Trail')
    await waitForInput('Reach', 470)
    expect(chip('Shock mount')).toHaveValue('high')
  })
})

describe('Chip overlays', () => {
  function legendItems(chart: string) {
    return within(screen.getByRole('list', { name: `${chart} legend` }))
      .getAllByRole('listitem')
      .map((item) => item.textContent)
  }

  it('every chart’s legend lists each chip combination, marking the active one', async () => {
    const user = userEvent.setup()
    await renderApp()

    for (const chart of ['Leverage ratio', 'Rear wheel travel vs shock stroke']) {
      expect(legendItems(chart)).toEqual(['Shock mount: High (active)', 'Shock mount: Low'])
    }

    await user.selectOptions(screen.getByRole('combobox', { name: 'Shock mount' }), 'Low')

    expect(legendItems('Leverage ratio')).toEqual([
      'Shock mount: High',
      'Shock mount: Low (active)',
    ])
  })

  it('draws the other combinations faint and the active one bold', async () => {
    await renderApp()

    const figure = screen.getByRole('figure', { name: 'Leverage ratio' })
    const opacities = [...figure.querySelectorAll('[data-series]')].map((g) =>
      g.getAttribute('stroke-opacity'),
    )
    expect(opacities.sort()).toEqual(['0.35', '1'])
  })

  it('above 16 combinations, shows only the current combination, with a note', async () => {
    // Five two-position chips: 32 combinations.
    const extra = ['a', 'b', 'c', 'd'].map((id) => ({
      id,
      label: `Chip ${id}`,
      default: 'one',
      positions: [
        { id: 'one', label: 'One', points: {} },
        { id: 'two', label: 'Two', points: {} },
      ],
    }))
    const trail = LIBRARY['generic/trail/M.json'] as BikeFile
    const [standard] = trail.configurations
    stubLibrary({
      ...LIBRARY,
      'generic/trail/M.json': {
        ...trail,
        configurations: [
          {
            ...standard,
            suspension: {
              ...standard!.suspension!,
              chips: [...standard!.suspension!.chips!, ...extra],
            },
          },
        ],
      },
    })
    await renderApp()

    for (const name of ['Leverage ratio', 'Rear wheel travel vs shock stroke']) {
      const figure = screen.getByRole('figure', { name })
      expect(within(figure).getByText(/current chip combination only/i)).toBeInTheDocument()
      expect(figure.querySelectorAll('[data-series]')).toHaveLength(1)
      expect(within(figure).queryByRole('list')).not.toBeInTheDocument()
    }
  })

  it('a jackshaft bike charts chain growth, kickback and anti-squat over its whole travel', async () => {
    // The test-only jackshaft fixture, served in place of the trail bike.
    stubLibrary({ ...LIBRARY, 'generic/trail/M.json': JACKSHAFT_BIKE })
    await renderApp()
    expect(readout(/^Rear wheel travel/)).toHaveTextContent('0 mm / 200 mm')

    for (const name of ['Chain growth', 'Pedal kickback', 'Anti-squat']) {
      const figure = screen.getByRole('figure', { name })
      const paths = [...figure.querySelectorAll('[data-series] path')].map(
        (path) => path.getAttribute('d') ?? '',
      )
      expect(paths.length).toBeGreaterThan(0)
      for (const d of paths) {
        expect(d).not.toMatch(/NaN|Infinity/)
        // One unbroken run across the travel: plenty of points, no gaps.
        expect(d.match(/L/g)?.length ?? 0).toBeGreaterThan(50)
      }
    }
  })

  it('a bike without chips shows a single curve and no legend', async () => {
    const trail = LIBRARY['generic/trail/M.json'] as BikeFile
    const [standard] = trail.configurations
    stubLibrary({
      ...LIBRARY,
      'generic/trail/M.json': {
        ...trail,
        configurations: [
          { ...standard, suspension: { ...standard!.suspension!, chips: undefined } },
        ],
      },
    })
    await renderApp()

    const figure = screen.getByRole('figure', { name: 'Leverage ratio' })
    expect(figure.querySelectorAll('[data-series]')).toHaveLength(1)
    expect(within(figure).queryByRole('list')).not.toBeInTheDocument()
    expect(within(figure).queryByText(/current chip combination only/i)).not.toBeInTheDocument()
  })
})

describe('Drivetrain', () => {
  function drivetrainPanel() {
    return screen.queryByRole('region', { name: 'Drivetrain' })
  }

  function plotted() {
    return within(screen.getByRole('group', { name: 'Plotted cog' }))
      .getAllByRole('radio')
      .filter((radio) => (radio as HTMLInputElement).checked)
      .map((radio) => radio.parentElement?.textContent)
  }

  function legendItems(chart: string) {
    return within(screen.getByRole('list', { name: `${chart} legend` }))
      .getAllByRole('listitem')
      .map((item) => item.textContent)
  }

  /** Each curve's id and whether it's drawn bold, in drawing order. */
  function curves(chart: string) {
    return [...screen.getByRole('figure', { name: chart }).querySelectorAll('[data-series]')].map(
      (g) => [g.getAttribute('data-series'), g.getAttribute('stroke-opacity') === '1'],
    )
  }

  function cogsField() {
    return screen.getByRole('textbox', { name: 'Cogs' }) as HTMLInputElement
  }

  const CASSETTE = [10, 12, 14, 16, 18, 21, 24, 28, 33, 39, 45, 52]

  /** The per-cog legend for the trail cassette, marking the `plotted` cog. */
  const cassetteLegend = (plotted: number) =>
    CASSETTE.map((cog) => (cog === plotted ? `${cog}T (plotted)` : `${cog}T`))

  it('shows the chainring and cogs, plotting the middle cog', async () => {
    await renderApp()

    expect(drivetrainPanel()).toBeInTheDocument()
    expect(inputValue('Chainring')).toBe(32)
    expect(cogsField().value).toBe('10, 12, 14, 16, 18, 21, 24, 28, 33, 39, 45, 52')
    expect(plotted()).toEqual(['24T'])
  })

  it('shows chain growth and pedal kickback per cog, highlighting the plotted one', async () => {
    const user = userEvent.setup()
    await renderApp()

    for (const [name, y] of [
      ['Chain growth', 'Chain growth (mm)'],
      ['Pedal kickback', 'Pedal kickback (°)'],
    ] as const) {
      const figure = screen.getByRole('figure', { name })
      expect(within(figure).getByText('Rear wheel travel (mm)')).toBeInTheDocument()
      expect(within(figure).getByText(y)).toBeInTheDocument()
      expect(legendItems(name)).toEqual(cassetteLegend(24))
      // Only the plotted cog is bold, drawn last so it sits on top.
      const drawn = curves(name)
      expect(drawn).toHaveLength(CASSETTE.length)
      expect(drawn.filter(([, bold]) => bold)).toEqual([[drawn.at(-1)![0], true]])
      expect(drawn.at(-1)![0]).toMatch(/-24$/)
    }

    await user.click(screen.getByRole('radio', { name: '33T' }))
    expect(legendItems('Chain growth')).toEqual(cassetteLegend(33))
    expect(curves('Pedal kickback').at(-1)).toEqual(['kickback-33', true])
  })

  it('changing the chainring changes the curves, marks the bike Modified, and Reset restores it', async () => {
    const user = userEvent.setup()
    await renderApp()
    const kickback = screen.getByRole('figure', { name: 'Pedal kickback' }).innerHTML
    const growth = screen.getByRole('figure', { name: 'Chain growth' }).innerHTML

    fireEvent.change(screen.getByRole('slider', { name: 'Chainring' }), {
      target: { value: '36' },
    })

    expect(inputValue('Chainring')).toBe(36)
    expect(screen.getByText('Modified')).toBeInTheDocument()
    expect(screen.getByRole('figure', { name: 'Pedal kickback' }).innerHTML).not.toBe(kickback)
    expect(screen.getByRole('figure', { name: 'Chain growth' }).innerHTML).not.toBe(growth)

    await user.click(screen.getByRole('button', { name: /reset to selected/i }))
    expect(inputValue('Chainring')).toBe(32)
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
    expect(screen.getByRole('figure', { name: 'Pedal kickback' }).innerHTML).toBe(kickback)
  })

  it('keeps the chainring to even sizes', async () => {
    const user = userEvent.setup()
    await renderApp()

    expect(screen.getByRole('slider', { name: 'Chainring' })).toHaveAttribute('step', '2')
    const field = screen.getByRole('spinbutton', { name: 'Chainring' })
    await user.clear(field)
    await user.type(field, '33{Enter}')

    expect(inputValue('Chainring')).toBe(34)
  })

  it('editing the cogs marks the bike Modified, and the plotted cog follows', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.clear(cogsField())
    await user.type(cogsField(), '50, 11 13{Enter}')

    expect(cogsField().value).toBe('11, 13, 50')
    expect(screen.getByText('Modified')).toBeInTheDocument()
    expect(plotted()).toEqual(['13T'])
    expect(legendItems('Chain growth')).toEqual(['11T', '13T (plotted)', '50T'])

    await user.click(screen.getByRole('button', { name: /reset to selected/i }))
    expect(cogsField().value).toBe('10, 12, 14, 16, 18, 21, 24, 28, 33, 39, 45, 52')
    expect(plotted()).toEqual(['24T'])
  })

  it('ignores a cog list with nothing valid in it', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.clear(cogsField())
    await user.type(cogsField(), 'abc{Enter}')

    expect(cogsField().value).toBe('10, 12, 14, 16, 18, 21, 24, 28, 33, 39, 45, 52')
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
  })

  it('the plotted cog is session state: not Modified, kept by Reset, back to default on load', async () => {
    const user = userEvent.setup()
    await renderApp()

    await user.click(screen.getByRole('radio', { name: '12T' }))
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('slider', { name: 'Chainring' }), {
      target: { value: '34' },
    })
    await user.click(screen.getByRole('button', { name: /reset to selected/i }))
    expect(plotted()).toEqual(['12T'])

    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    expect(drivetrainPanel()).not.toBeInTheDocument()
    await user.selectOptions(picker('Model'), 'Trail')
    await waitForInput('Reach', 470)
    expect(plotted()).toEqual(['24T'])
  })
})

describe('Centre of mass, anti-squat and anti-rise', () => {
  function comPanel() {
    return screen.queryByRole('region', { name: 'Centre of mass' })
  }

  function figure(name: 'Anti-squat' | 'Anti-rise') {
    return screen.getByRole('figure', { name })
  }

  /** A Derived panel length in the ground stance: the effective value when shown. */
  function stanceValue(label: string) {
    const text = derivedValue(label)?.textContent ?? ''
    const effective = /\(effective (-?\d+) mm\)/.exec(text)
    return Number(effective ? effective[1] : /^(-?\d+) mm/.exec(text)![1])
  }

  /** The curves only, without the current-travel marker. */
  function curves(name: 'Anti-squat' | 'Anti-rise') {
    return [...figure(name).querySelectorAll('[data-series] path')].map((p) => p.getAttribute('d'))
  }

  it('derives the CoM height as BB height at sag + 1.2 × stack', async () => {
    const user = userEvent.setup()
    await renderApp()

    const panel = comPanel()!
    const derived = inputValue('CoM height')
    expect(within(panel).getByText(`Derived: ${derived} mm`)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Sag' }))
    const expected = mmValue('BB height') + 1.2 * stanceValue('Stack')
    // Both readouts round to whole mm.
    expect(Math.abs(derived - expected)).toBeLessThanOrEqual(2)
    expect(screen.getByRole('button', { name: 'Reset to derived' })).toBeDisabled()
  })

  it('shows anti-squat per cog and anti-rise, with markers and the CoM in use', async () => {
    await renderApp()
    const com = inputValue('CoM height')

    for (const [name, y] of [
      ['Anti-squat', 'Anti-squat (%)'],
      ['Anti-rise', 'Anti-rise (%)'],
    ] as const) {
      const chart = figure(name)
      expect(within(chart).getByText('Rear wheel travel (mm)')).toBeInTheDocument()
      expect(within(chart).getByText(y)).toBeInTheDocument()
      expect(within(chart).getByRole('img', { name: /current travel/i })).toBeInTheDocument()
      expect(
        within(chart).getByText(new RegExp(`CoM height ${com} mm \\(derived, approximate\\)`)),
      ).toBeVisible()
      expect(curves(name).length).toBeGreaterThan(0)
    }
    expect(
      within(screen.getByRole('list', { name: 'Anti-squat legend' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      '10T',
      '12T',
      '14T',
      '16T',
      '18T',
      '21T',
      '24T (plotted)',
      '28T',
      '33T',
      '39T',
      '45T',
      '52T',
    ])
    // Anti-rise has one curve per chip combination.
    expect(figure('Anti-rise').querySelectorAll('[data-series]')).toHaveLength(2)
  })

  it('an override changes the curves, and "Reset to derived" restores them', async () => {
    const user = userEvent.setup()
    await renderApp()
    const derived = inputValue('CoM height')
    const antiSquat = curves('Anti-squat')
    const antiRise = curves('Anti-rise')

    const field = screen.getByRole('spinbutton', { name: 'CoM height' })
    await user.clear(field)
    await user.type(field, '1500{Enter}')

    expect(inputValue('CoM height')).toBe(1500)
    expect(curves('Anti-squat')).not.toEqual(antiSquat)
    expect(curves('Anti-rise')).not.toEqual(antiRise)
    expect(
      within(figure('Anti-squat')).getByText(/CoM height 1500 mm \(overridden\)/),
    ).toBeVisible()
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Reset to derived' }))
    expect(inputValue('CoM height')).toBe(derived)
    expect(curves('Anti-squat')).toEqual(antiSquat)
    expect(curves('Anti-rise')).toEqual(antiRise)
  })

  it('the front slider does not change the curves', async () => {
    const user = userEvent.setup()
    await renderApp()
    await user.click(screen.getByRole('checkbox', { name: 'Link travel' }))
    const antiSquat = curves('Anti-squat')

    fireEvent.change(screen.getByRole('slider', { name: 'Front travel' }), {
      target: { value: '100' },
    })

    expect(curves('Anti-squat')).toEqual(antiSquat)
  })

  it('the override is per-bike session state: kept by Reset, cleared when a bike loads', async () => {
    const user = userEvent.setup()
    await renderApp()
    const derived = inputValue('CoM height')

    const field = screen.getByRole('spinbutton', { name: 'CoM height' })
    await user.clear(field)
    await user.type(field, '1400{Enter}')
    fireEvent.change(screen.getByRole('slider', { name: 'Chainring' }), {
      target: { value: '34' },
    })
    await user.click(screen.getByRole('button', { name: /reset to selected/i }))
    expect(inputValue('CoM height')).toBe(1400)

    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    expect(comPanel()).not.toBeInTheDocument()
    await user.selectOptions(picker('Model'), 'Trail')
    await waitForInput('Reach', 470)
    expect(inputValue('CoM height')).toBe(derived)
  })
})

describe('Pivot and shock editing', () => {
  async function typeInto(name: string, value: string) {
    const user = userEvent.setup()
    const field = screen.getByRole('spinbutton', { name })
    await user.clear(field)
    await user.type(field, `${value}{Enter}`)
  }

  function totalRearTravel() {
    const text = readout(/^Rear wheel travel/)?.textContent ?? ''
    return Number(/\/ (\d+) mm$/.exec(text)?.[1])
  }

  it('lists an x/y field pair for every suspension point, in reference coordinates', async () => {
    await renderApp()

    const panel = screen.getByRole('region', { name: 'Pivots' })
    expect(within(panel).getByRole('spinbutton', { name: 'mainPivot x' })).toHaveValue(-55)
    expect(within(panel).getByRole('spinbutton', { name: 'mainPivot y' })).toHaveValue(65)
    expect(within(panel).getByRole('spinbutton', { name: 'rearAxle x' })).toHaveValue(-433.964)
    expect(within(panel).getAllByRole('spinbutton')).toHaveLength(14)
  })

  it('editing a pivot’s x changes the Derived values and shows Modified; Reset restores them', async () => {
    const user = userEvent.setup()
    await renderApp()
    expect(derivedValue('Chainstay')).toHaveTextContent('435 mm')
    const wheelbase = mmValue('Wheelbase')

    await typeInto('rearAxle x', '-450')

    expect(screen.getByText('Modified')).toBeInTheDocument()
    expect(mmValue('Chainstay')).toBe(451)
    expect(mmValue('Wheelbase')).toBeGreaterThan(wheelbase)

    await user.click(screen.getByRole('button', { name: /reset to selected/i }))

    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
    expect(inputValue('rearAxle x')).toBe(-433.964)
    expect(derivedValue('Chainstay')).toHaveTextContent('435 mm')
    expect(mmValue('Wheelbase')).toBe(wheelbase)
  })

  it('an impossible pivot shows an error naming the point and keeps the last valid readouts', async () => {
    await renderApp()
    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '20' },
    })
    const bbHeight = mmValue('BB height')
    const travel = readout(/^Rear wheel travel/)?.textContent
    const leverage = screen.getByRole('figure', { name: 'Leverage ratio' }).innerHTML

    // Far beyond the shock's reach from its frame eye.
    await typeInto('shockRockerEye y', '2000')

    const panel = screen.getByRole('region', { name: 'Pivots' })
    expect(within(panel).getByRole('alert')).toHaveTextContent(/shockRockerEye/)
    expect(within(panel).getByRole('spinbutton', { name: 'shockRockerEye y' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    expect(inputValue('shockRockerEye y')).toBe(2000)
    expect(screen.getByText('Modified')).toBeInTheDocument()
    expect(mmValue('BB height')).toBe(bbHeight)
    expect(readout(/^Rear wheel travel/)).toHaveTextContent(travel!)
    expect(screen.getByRole('figure', { name: 'Leverage ratio' }).innerHTML).toBe(leverage)

    await typeInto('shockRockerEye y', '370')

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
  })

  it('shows the shock’s eye-to-eye and stroke', async () => {
    await renderApp()

    const panel = screen.getByRole('region', { name: 'Shock' })
    expect(within(panel).getByRole('spinbutton', { name: 'Eye to eye' })).toHaveValue(210)
    expect(within(panel).getByRole('spinbutton', { name: 'Stroke' })).toHaveValue(55)
  })

  it('a shorter stroke reduces the total travel and the rear slider’s range', async () => {
    await renderApp()
    const total = totalRearTravel()

    await typeInto('Stroke', '50')

    expect(screen.getByText('Modified')).toBeInTheDocument()
    expect(totalRearTravel()).toBeLessThan(total - 5)
    expect(screen.getByRole('slider', { name: 'Rear travel' })).toHaveAttribute('max', '50')
    expect(readout(/^Shock stroke/)).toHaveTextContent('Shock stroke 0 / 50 mm')
  })

  it('a shorter stroke pulls the rear slider back inside it', async () => {
    await renderApp()
    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '55' },
    })

    await typeInto('Stroke', '45')

    expect(readout(/^Shock stroke/)).toHaveTextContent('Shock stroke 45 / 45 mm')
  })

  it('a longer eye-to-eye re-assembles the top-out pose and changes the total travel', async () => {
    await renderApp()
    const total = totalRearTravel()
    const bbHeight = mmValue('BB height')

    await typeInto('Eye to eye', '220')

    expect(screen.getByText('Modified')).toBeInTheDocument()
    expect(totalRearTravel()).not.toBe(total)
    expect(mmValue('BB height')).toBeGreaterThan(bbHeight)
  })

  it('a stroke the linkage can’t reach shows an error on the Stroke field', async () => {
    await renderApp()
    const total = totalRearTravel()

    await typeInto('Stroke', '100')

    const panel = screen.getByRole('region', { name: 'Shock' })
    expect(within(panel).getByRole('alert')).toHaveTextContent(/stroke/i)
    expect(totalRearTravel()).toBe(total)
  })

  it('hides Chainstay and BB drop for the trail bike, and shows them for the hardtail', async () => {
    const user = userEvent.setup()
    await renderApp()

    expect(screen.queryByRole('spinbutton', { name: 'Chainstay' })).not.toBeInTheDocument()
    expect(screen.queryByRole('spinbutton', { name: 'BB drop' })).not.toBeInTheDocument()
    expect(derivedValue('Chainstay')).toHaveTextContent('435 mm')

    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)

    expect(inputValue('Chainstay')).toBe(430)
    expect(inputValue('BB drop')).toBe(50)
    expect(screen.queryByRole('region', { name: 'Pivots' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Shock' })).not.toBeInTheDocument()
  })

  it('Reset after a pivot edit keeps the chips and the travel', async () => {
    const user = userEvent.setup()
    await renderApp()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Shock mount' }), 'Low')
    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '20' },
    })

    await typeInto('mainPivot y', '70')
    await user.click(screen.getByRole('button', { name: /reset to selected/i }))

    expect(screen.getByRole('combobox', { name: 'Shock mount' })).toHaveValue('low')
    expect(readout(/^Shock stroke/)).toHaveTextContent('Shock stroke 20 / 55 mm')
  })
})

describe('Pivot dragging', () => {
  const HINT = /return to top-out with default chips to drag pivots/i
  let ctx: ReturnType<typeof recordingContext>
  let resize: (width: number, height: number) => void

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
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx.context as never)
  })

  /**
   * Where the last frame drew mainPivot, in CSS px. The pivot centres are the
   * frame's last six arcs, mainPivot first.
   */
  function drawnMainPivot() {
    const arcs = ctx.calls.filter((c) => c.name === 'arc')
    const [x, y] = arcs.at(-6)!.args as number[]
    return { x: x!, y: y! }
  }

  function canvas() {
    return screen.getByRole('img', { name: /bike/i })
  }

  /** Presses at `from` and moves to `to`; returns the release. */
  function dragTo(from: { x: number; y: number }, to: { x: number; y: number }) {
    const c = canvas()
    fireEvent.pointerDown(c, { pointerId: 1, button: 0, clientX: from.x, clientY: from.y })
    fireEvent.pointerMove(c, { pointerId: 1, clientX: (from.x + to.x) / 2, clientY: to.y })
    fireEvent.pointerMove(c, { pointerId: 1, clientX: to.x, clientY: to.y })
    return () => fireEvent.pointerUp(c, { pointerId: 1, clientX: to.x, clientY: to.y })
  }

  function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
    dragTo(from, to)()
  }

  async function renderSized() {
    await renderAppWithCanvas()
    act(() => resize(800, 500))
  }

  it('dragging a pivot updates its number fields and shows Modified, without refitting', async () => {
    await renderSized()
    const start = drawnMainPivot()
    const tyre = ctx.strokedArcs().at(-1)!.radius
    const target = { x: start.x + 12, y: start.y - 6 }

    const release = dragTo({ x: start.x + 3, y: start.y + 2 }, target)

    expect(screen.getByText('Modified')).toBeInTheDocument()
    expect(inputValue('mainPivot x')).toBeGreaterThan(-55)
    expect(inputValue('mainPivot y')).toBeGreaterThan(65)
    expect(inputValue('horstPivot x')).toBe(-392)
    // While held, the view doesn't move, so the pivot sits under the pointer
    // (to the 0.1 mm the fields hold) at the same scale.
    const end = drawnMainPivot()
    expect(end.x).toBeCloseTo(target.x, 0)
    expect(end.y).toBeCloseTo(target.y, 0)
    expect(ctx.strokedArcs().at(-1)!.radius).toBe(tyre)

    release()
    const x = inputValue('mainPivot x')
    fireEvent.pointerMove(canvas(), { pointerId: 1, clientX: target.x + 40, clientY: target.y })
    expect(inputValue('mainPivot x')).toBe(x)
    expect(ctx.strokedArcs().at(-1)!.radius).toBe(tyre)
  })

  it('maps through the fork compression, so the pivot follows the pointer', async () => {
    await renderSized()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Link travel' }))
    fireEvent.change(screen.getByRole('slider', { name: 'Front travel' }), {
      target: { value: '120' },
    })
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()
    const start = drawnMainPivot()
    const target = { x: start.x - 10, y: start.y + 8 }

    dragTo(start, target)

    expect(screen.getByText('Modified')).toBeInTheDocument()
    const end = drawnMainPivot()
    expect(end.x).toBeCloseTo(target.x, 0)
    expect(end.y).toBeCloseTo(target.y, 0)
  })

  it('does nothing away from a pivot', async () => {
    await renderSized()
    const start = drawnMainPivot()

    drag({ x: start.x, y: start.y + 9 }, { x: start.x + 30, y: start.y + 30 })

    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
  })

  it('at a non-top-out stroke, dragging does nothing and the hint is shown', async () => {
    await renderSized()
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()
    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '20' },
    })
    const start = drawnMainPivot()

    drag(start, { x: start.x + 12, y: start.y - 6 })

    expect(screen.getByText(HINT)).toBeInTheDocument()
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()
    expect(inputValue('mainPivot x')).toBe(-55)
  })

  it('with a non-default chip, dragging does nothing and the hint is shown', async () => {
    const user = userEvent.setup()
    await renderSized()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Shock mount' }), 'Low')
    const start = drawnMainPivot()

    drag(start, { x: start.x + 12, y: start.y - 6 })

    expect(screen.getByText(HINT)).toBeInTheDocument()
    expect(screen.queryByText('Modified')).not.toBeInTheDocument()

    await user.selectOptions(screen.getByRole('combobox', { name: 'Shock mount' }), 'High')
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()
  })

  it('shows no hint for a hardtail', async () => {
    const user = userEvent.setup()
    await renderSized()
    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    fireEvent.change(screen.getByRole('slider', { name: 'Front travel' }), {
      target: { value: '50' },
    })

    expect(screen.queryByText(HINT)).not.toBeInTheDocument()
  })
})

describe('Load errors', () => {
  it('shows a validation error and keeps the last bike when a file is invalid', async () => {
    stubLibrary({
      ...LIBRARY,
      'generic/xc/M.json': { ...(LIBRARY['generic/xc/M.json'] as object), schemaVersion: 2 },
    })
    const user = userEvent.setup()
    await renderApp()

    await user.selectOptions(picker('Model'), 'XC')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/generic\/xc\/M\.json/)
    expect(alert).toHaveTextContent(/schemaVersion/)
    expect(inputValue('Reach')).toBe(470)
    expect(screen.getByRole('option', { name: 'Trail', selected: true })).toBeInTheDocument()

    // Still usable: another bike loads and clears the message.
    await user.selectOptions(picker('Brand'), 'Acme')
    await waitForInput('Reach', 430)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows a load error when a bike file cannot be fetched', async () => {
    stubLibrary({ ...LIBRARY, 'generic/xc/M.json': NETWORK_ERROR })
    const user = userEvent.setup()
    await renderApp()

    await user.selectOptions(picker('Model'), 'XC')

    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn.t load/i)
    expect(inputValue('Reach')).toBe(470)
  })

  it('shows a load error when the library index is missing', async () => {
    stubLibrary({})
    render(<App />)

    expect(await screen.findByRole('alert')).toHaveTextContent(/index\.json.*404/i)
  })
})

describe('Opening a bike file', () => {
  /** Acme Ridge L, edited so it's told apart from the library copy: reach 505 in Low. */
  function ridgeFile(): BikeFile {
    const ridge = structuredClone(LIBRARY['acme/ridge-2025/L.json']) as BikeFile
    ridge.configurations[1]!.frame.reach = 505
    return ridge
  }

  async function openFile(contents: unknown, name = 'L.json') {
    const user = userEvent.setup()
    const text = typeof contents === 'string' ? contents : JSON.stringify(contents)
    await user.upload(
      screen.getByLabelText('Open file'),
      new File([text], name, { type: 'application/json' }),
    )
    return user
  }

  it('the picker has no Loaded bikes group until a file is opened', async () => {
    await renderApp()

    expect(optionLabels(picker('Brand'))).toEqual(['Acme', 'Generic'])
    expect(within(picker('Brand')).queryAllByRole('group')).toHaveLength(0)
  })

  it('opens a bike file under Loaded bikes, with all its configurations', async () => {
    await renderApp()

    await openFile(ridgeFile())

    await waitForInput('Reach', 505)
    expect(screen.getByRole('option', { name: 'Loaded bikes', selected: true })).toBeInTheDocument()
    expect(optionLabels(picker('Model'))).toEqual(['Acme Ridge 2025'])
    expect(optionLabels(picker('Size'))).toEqual(['L'])
    expect(optionLabels(picker('Configuration'))).toEqual(['High', 'Low'])
    expect(screen.getByRole('option', { name: 'Low', selected: true })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: /derived geometry/i })).toBeInTheDocument()

    const user = userEvent.setup()
    await user.selectOptions(picker('Configuration'), 'High')
    expect(inputValue('Reach')).toBe(500)
  })

  it('selecting a loaded bike again comes from memory, and Reset returns to the file', async () => {
    const fetchMock = stubLibrary()
    await renderApp()
    const user = await openFile(ridgeFile())
    await waitForInput('Reach', 505)

    await user.selectOptions(picker('Brand'), 'Generic')
    await waitForInput('Reach', 460)
    expect(picker('Model')).toHaveValue('generic/hardtail')
    const fetches = fetchMock.mock.calls.length
    await user.selectOptions(picker('Brand'), 'Loaded bikes')
    await waitForInput('Reach', 505)
    expect(fetchMock.mock.calls.length).toBe(fetches)

    fireEvent.change(screen.getByRole('slider', { name: 'Reach' }), { target: { value: '520' } })
    await user.click(screen.getByRole('button', { name: /reset to selected/i }))
    expect(inputValue('Reach')).toBe(505)
  })

  it('a loaded copy of a library bike leaves the library entry alone', async () => {
    await renderApp()
    const user = await openFile(ridgeFile())
    await waitForInput('Reach', 505)

    await user.selectOptions(picker('Brand'), 'Acme')
    await waitForInput('Reach', 430)
    await user.selectOptions(picker('Size'), 'L')

    await waitForInput('Reach', 495)
    expect(optionLabels(picker('Model'))).toEqual(['Ridge 2025'])
  })

  it('re-opening a bike file with the same brand, model, year and size replaces it', async () => {
    await renderApp()
    await openFile(ridgeFile())
    await waitForInput('Reach', 505)
    const edited = ridgeFile()
    edited.configurations[1]!.frame.reach = 510
    const small = structuredClone(LIBRARY['acme/ridge-2025/S.json'])

    await openFile(edited)
    await waitForInput('Reach', 510)
    await openFile(small, 'S.json')
    await waitForInput('Reach', 430)

    expect(optionLabels(picker('Model'))).toEqual(['Acme Ridge 2025'])
    // In the order they were opened.
    expect(optionLabels(picker('Size'))).toEqual(['L', 'S'])
    const user = userEvent.setup()
    await user.selectOptions(picker('Size'), 'L')
    await waitForInput('Reach', 510)
  })

  it('a file that isn’t a bike file shows an alert and keeps the current bike', async () => {
    await renderApp()

    await openFile({ hello: 1 }, 'other.json')

    expect(await screen.findByRole('alert')).toHaveTextContent(/other\.json.*Not a bike file/)
    expect(inputValue('Reach')).toBe(470)
    expect(picker('Brand')).toHaveValue('Generic')
  })

  it('an invalid bike file lists its errors and keeps the current bike', async () => {
    await renderApp()

    await openFile({ ...ridgeFile(), schemaVersion: 2 })

    expect(await screen.findByRole('alert')).toHaveTextContent(/schemaVersion/)
    expect(inputValue('Reach')).toBe(470)
    expect(within(picker('Brand')).queryByRole('option', { name: 'Loaded bikes' })).toBeNull()
  })

  it('a file that isn’t JSON shows an alert, cleared by a good file', async () => {
    await renderApp()

    await openFile('{not json', 'broken.json')
    expect(await screen.findByRole('alert')).toHaveTextContent(/broken\.json.*valid JSON/)

    await openFile(ridgeFile())
    await waitForInput('Reach', 505)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('picking another bike clears the alert from a failed open', async () => {
    await renderApp()
    const user = await openFile('{not json', 'broken.json')
    expect(await screen.findByRole('alert')).toHaveTextContent(/broken\.json/)

    await user.selectOptions(picker('Brand'), 'Acme')

    await waitForInput('Reach', 430)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('Opening a tracing project', () => {
  /** The generic trail bike, typed in Trace mode with reach 480 so it's told apart. */
  function trailTrace(): TraceProject {
    const opened = importBike(structuredClone(LIBRARY['generic/trail/M.json']) as BikeFile)
    if (!opened.ok) throw new Error(opened.errors.join('\n'))
    opened.project.geometry.frame.reach = 480
    return opened.project
  }

  async function openFile(contents: unknown, name = 'M.trace.json') {
    const user = userEvent.setup()
    await user.upload(
      screen.getByLabelText('Open file'),
      new File([JSON.stringify(contents)], name, { type: 'application/json' }),
    )
    return user
  }

  it('opens as a one-configuration bike under Loaded bikes', async () => {
    await renderApp()

    await openFile(trailTrace())

    await waitForInput('Reach', 480)
    expect(screen.getByRole('option', { name: 'Loaded bikes', selected: true })).toBeInTheDocument()
    expect(optionLabels(picker('Model'))).toEqual(['Generic Trail'])
    expect(optionLabels(picker('Size'))).toEqual(['M'])
    expect(optionLabels(picker('Configuration'))).toHaveLength(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('list', { name: /warnings/i })).not.toBeInTheDocument()
  })

  it('shows export warnings in amber without blocking the load', async () => {
    await renderApp()
    const project = trailTrace()
    // The typed rear axle puts the chainstay at 435.
    project.geometry.frame.chainstayLength = 440

    await openFile(project)

    await waitForInput('Reach', 480)
    expect(screen.getByRole('list', { name: /warnings/i })).toHaveTextContent(
      /chainstayLength 440 → 435/,
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('a project that won’t export lists its errors and keeps the current bike', async () => {
    await renderApp()
    const project = trailTrace()
    delete project.typed.rockerPivot

    await openFile(project)

    expect(await screen.findByRole('alert')).toHaveTextContent(/rockerPivot/)
    expect(inputValue('Reach')).toBe(470)
    expect(within(picker('Brand')).queryByRole('option', { name: 'Loaded bikes' })).toBeNull()
  })

  it('a project that isn’t valid lists its errors and keeps the current bike', async () => {
    await renderApp()

    await openFile({ traceVersion: 1 })

    expect(await screen.findByRole('alert')).toHaveTextContent(/bike/)
    expect(inputValue('Reach')).toBe(470)
  })
})

describe('Drawing', () => {
  let ctx: ReturnType<typeof recordingContext>
  let resize: (width: number, height: number) => void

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
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx.context as never)
  })

  /** Last drawn tyre radius on screen: a fixed radius in mm times the scale. */
  function drawnTyreRadius() {
    // Tyres are the whole stroked circles; the chain's wraps are partial arcs.
    return (
      ctx
        .strokedArcs()
        .filter((arc) => arc.full)
        .at(-1)?.radius ?? NaN
    )
  }

  it('refits when another bike is selected, but not for a small edit', async () => {
    const user = userEvent.setup()
    await renderAppWithCanvas()
    act(() => resize(800, 500))
    const initial = drawnTyreRadius()

    fireEvent.change(screen.getByRole('slider', { name: 'Reach' }), { target: { value: '480' } })
    expect(drawnTyreRadius()).toBe(initial)

    await user.selectOptions(picker('Brand'), 'Acme')
    await waitForInput('Reach', 430)
    await user.selectOptions(picker('Size'), 'L')
    await waitForInput('Reach', 495)
    // The L is longer than the edited trail bike, so a fresh fit draws it smaller.
    // The canvas redraws in an effect, which can land just after the input updates.
    await vi.waitFor(() => expect(drawnTyreRadius()).toBeLessThan(initial))
  })

  it('draws the Santa Cruz V10 from the library as a silhouette with a coil shock', async () => {
    const root = resolve(import.meta.dirname, '../public/bikes')
    const { index } = buildLibrary(root)
    const files: Record<string, unknown> = { 'index.json': index }
    for (const { path } of index.brands.flatMap((b) => b.models).flatMap((m) => m.sizes)) {
      files[path] = JSON.parse(readFileSync(join(root, path), 'utf8'))
    }
    stubLibrary(files)
    const user = userEvent.setup()
    await renderAppWithCanvas()
    act(() => resize(800, 500))
    const silhouettes = () => ctx.calls.filter((c) => c.name === 'fill' && c.args[0] === 'evenodd')
    // The generic Trail it opens on has a silhouette too.
    await vi.waitFor(() => expect(silhouettes().length).toBeGreaterThan(0))
    ctx.calls.length = 0

    await user.selectOptions(picker('Brand'), 'Santa Cruz')
    // It opens on the first size, the MX S.
    await waitForInput('Reach', 419)
    expect(picker('Size')).toHaveValue('S')
    expect(optionLabels(picker('Size'))).toEqual(['S', 'M', 'L', 'XL'])
    await vi.waitFor(() => expect(silhouettes().length).toBeGreaterThan(0))
    expect(screen.getByRole('combobox', { name: 'Lower link chip' })).toBeInTheDocument()

    ctx.calls.length = 0
    await user.selectOptions(picker('Size'), 'XL')
    await waitForInput('Reach', 499)
    await vi.waitFor(() => expect(silhouettes().length).toBeGreaterThan(0))
    expect(screen.getByRole('combobox', { name: 'Shock spring type' })).toHaveValue('coil')
    expect(screen.getByRole('combobox', { name: 'Lower link chip' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Rear centre' })).toBeInTheDocument()
  })

  it('draws the Pivot Phoenix from the library as a silhouette with an air shock and its chips', async () => {
    const root = resolve(import.meta.dirname, '../public/bikes')
    const { index } = buildLibrary(root)
    const files: Record<string, unknown> = { 'index.json': index }
    for (const { path } of index.brands.flatMap((b) => b.models).flatMap((m) => m.sizes)) {
      files[path] = JSON.parse(readFileSync(join(root, path), 'utf8'))
    }
    stubLibrary(files)
    const user = userEvent.setup()
    await renderAppWithCanvas()
    act(() => resize(800, 500))
    const silhouettes = () => ctx.calls.filter((c) => c.name === 'fill' && c.args[0] === 'evenodd')
    // Clear the opening Trail's silhouette so only the picked bike's counts.
    await vi.waitFor(() => expect(silhouettes().length).toBeGreaterThan(0))
    ctx.calls.length = 0

    await user.selectOptions(picker('Brand'), 'Pivot')
    await waitForInput('Reach', 515)
    expect(picker('Size')).toHaveValue('S4')
    await vi.waitFor(() => expect(silhouettes().length).toBeGreaterThan(0))
    expect(screen.getByRole('combobox', { name: 'Shock spring type' })).toHaveValue('air')
    expect(screen.getByRole('combobox', { name: 'Flip chip' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Suspension chip' })).toBeInTheDocument()
  })

  it('draws the Specialized Demo 11 from the library as a silhouette with a coil shock and its flip chip', async () => {
    const root = resolve(import.meta.dirname, '../public/bikes')
    const { index } = buildLibrary(root)
    const files: Record<string, unknown> = { 'index.json': index }
    for (const { path } of index.brands.flatMap((b) => b.models).flatMap((m) => m.sizes)) {
      files[path] = JSON.parse(readFileSync(join(root, path), 'utf8'))
    }
    stubLibrary(files)
    const user = userEvent.setup()
    await renderAppWithCanvas()
    act(() => resize(800, 500))
    const silhouettes = () => ctx.calls.filter((c) => c.name === 'fill' && c.args[0] === 'evenodd')
    // Clear the opening Trail's silhouette so only the picked bike's counts.
    await vi.waitFor(() => expect(silhouettes().length).toBeGreaterThan(0))
    ctx.calls.length = 0

    await user.selectOptions(picker('Brand'), 'Specialized')
    await waitForInput('Reach', 500)
    expect(picker('Size')).toHaveValue('S5')
    await vi.waitFor(() => expect(silhouettes().length).toBeGreaterThan(0))
    expect(screen.getByRole('combobox', { name: 'Shock spring type' })).toHaveValue('coil')
    expect(screen.getByRole('combobox', { name: 'Flip chip' })).toBeInTheDocument()
  })

  it('draws the RMU Nighttrain from the library as a silhouette with its stock air shock', async () => {
    const root = resolve(import.meta.dirname, '../public/bikes')
    const { index } = buildLibrary(root)
    const files: Record<string, unknown> = { 'index.json': index }
    for (const { path } of index.brands.flatMap((b) => b.models).flatMap((m) => m.sizes)) {
      files[path] = JSON.parse(readFileSync(join(root, path), 'utf8'))
    }
    stubLibrary(files)
    const user = userEvent.setup()
    await renderAppWithCanvas()
    act(() => resize(800, 500))
    const silhouettes = () => ctx.calls.filter((c) => c.name === 'fill' && c.args[0] === 'evenodd')
    // Clear the opening Trail's silhouette so only the picked bike's counts.
    await vi.waitFor(() => expect(silhouettes().length).toBeGreaterThan(0))
    ctx.calls.length = 0

    await user.selectOptions(picker('Brand'), 'RMU')
    await waitForInput('Reach', 510)
    expect(picker('Size')).toHaveValue('S4')
    await vi.waitFor(() => expect(silhouettes().length).toBeGreaterThan(0))
    expect(screen.getByRole('combobox', { name: 'Shock spring type' })).toHaveValue('air')
    expect(screen.queryByRole('combobox', { name: 'Flip chip' })).not.toBeInTheDocument()
  })

  it('keeps the scale while the fork moves through its travel', async () => {
    const user = userEvent.setup()
    await renderAppWithCanvas()
    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    act(() => resize(800, 500))
    const initial = drawnTyreRadius()
    const draws = ctx.strokedArcs().length

    fireEvent.change(screen.getByRole('slider', { name: 'Front travel' }), {
      target: { value: '130' },
    })

    expect(ctx.strokedArcs().length).toBeGreaterThan(draws)
    expect(drawnTyreRadius()).toBe(initial)
  })

  it('keeps the scale while the rear moves through its travel', async () => {
    await renderAppWithCanvas()
    act(() => resize(800, 500))
    const initial = drawnTyreRadius()
    const draws = ctx.strokedArcs().length

    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '55' },
    })

    expect(ctx.strokedArcs().length).toBeGreaterThan(draws)
    expect(drawnTyreRadius()).toBe(initial)
  })

  it('keeps the scale while playing through the travel', async () => {
    await renderAppWithCanvas()
    act(() => resize(800, 500))
    const initial = drawnTyreRadius()
    const draws = ctx.strokedArcs().length
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })

    try {
      fireEvent.click(screen.getByRole('button', { name: 'Play' }))
      for (let i = 0; i < 6; i++) act(() => vi.advanceTimersByTime(250))
    } finally {
      vi.useRealTimers()
    }

    expect(ctx.strokedArcs().length).toBeGreaterThan(draws)
    expect(drawnTyreRadius()).toBe(initial)
  })

  it('keeps the scale when a chip is flipped', async () => {
    const user = userEvent.setup()
    await renderAppWithCanvas()
    act(() => resize(800, 500))
    const initial = drawnTyreRadius()
    const draws = ctx.strokedArcs().length

    await user.selectOptions(screen.getByRole('combobox', { name: 'Shock mount' }), 'Low')
    await user.selectOptions(screen.getByRole('combobox', { name: 'Shock mount' }), 'High')

    await vi.waitFor(() => expect(ctx.strokedArcs().length).toBeGreaterThan(draws))
    expect(drawnTyreRadius()).toBe(initial)
  })

  it('draws the shock as the Springs panel’s spring type: a coil, or an air can', async () => {
    const user = userEvent.setup()
    await renderAppWithCanvas()
    act(() => resize(800, 500))
    // The coil is a zig-zag: a run of straight segments that turns left, right, left…
    const turn = ([a, b]: [Point, Point], [, c]: [Point, Point]) =>
      Math.sign((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x))
    const zigZag = (segments: [Point, Point][]) =>
      segments.length >= 10 &&
      segments
        .slice(2)
        .every((s, i) => turn(segments[i]!, segments[i + 1]!) === -turn(segments[i + 1]!, s))
    const coils = (since: number) =>
      ctx
        .strokedPaths()
        .slice(since)
        .filter((path) => path.arcs.length === 0 && zigZag(path.segments))
    expect(coils(0).length).toBeGreaterThan(0)

    const before = ctx.strokedPaths().length
    await user.selectOptions(screen.getByRole('combobox', { name: 'Shock spring type' }), 'Air')
    await vi.waitFor(() => expect(ctx.strokedPaths().length).toBeGreaterThan(before))
    expect(coils(before)).toHaveLength(0)

    const air = ctx.strokedPaths().length
    await user.selectOptions(screen.getByRole('combobox', { name: 'Shock spring type' }), 'Coil')
    await vi.waitFor(() => expect(coils(air).length).toBeGreaterThan(0))
  })

  it('keeps the scale when switching configuration, so configurations can be compared', async () => {
    const user = userEvent.setup()
    await renderAppWithCanvas()
    await user.selectOptions(picker('Brand'), 'Acme')
    await waitForInput('Reach', 430)
    act(() => resize(800, 500))
    const initial = drawnTyreRadius()

    await user.selectOptions(picker('Configuration'), 'High')
    expect(drawnTyreRadius()).toBe(initial)
  })
})

describe('Seed library', () => {
  const ROOT = resolve(import.meta.dirname, '../public/bikes')

  /** The committed seed files, served as the library. */
  function seedLibrary() {
    const { index } = buildLibrary(ROOT)
    const files: Record<string, unknown> = { 'index.json': index }
    for (const { path } of index.brands.flatMap((b) => b.models).flatMap((m) => m.sizes)) {
      files[path] = JSON.parse(readFileSync(join(ROOT, path), 'utf8'))
    }
    return files
  }

  it.each([
    { model: 'XC', reach: 450, travel: 109, stroke: 50, fork: 120 },
    { model: 'Trail', reach: 470, travel: 139, stroke: 55, fork: 150 },
  ])(
    'the $model seed loads with both sliders, air springs and charts',
    async ({ model, reach, travel, stroke, fork }) => {
      stubLibrary(seedLibrary())
      const user = userEvent.setup()
      await renderApp()

      await user.selectOptions(picker('Model'), model)
      await waitForInput('Reach', reach)

      expect(screen.getByRole('slider', { name: 'Rear travel' })).toBeInTheDocument()
      expect(screen.getByRole('slider', { name: 'Front travel' })).toBeInTheDocument()
      expect(readout(/^Rear wheel travel/)).toHaveTextContent(`0 mm / ${travel} mm`)
      expect(readout(/^Shock stroke/)).toHaveTextContent(`0 / ${stroke} mm`)
      expect(readout(/^Fork travel/)).toHaveTextContent(`0 / ${fork} mm`)
      expect(screen.getByRole('combobox', { name: 'Shock spring type' })).toHaveValue('air')
      expect(screen.getByRole('combobox', { name: 'Fork spring type' })).toHaveValue('air')
      expect(screen.getByRole('figure', { name: 'Leverage ratio' })).toBeInTheDocument()
    },
  )

  it('the Trail seed flips its shock-mount chip between High and Low, and Low sits lower', async () => {
    stubLibrary(seedLibrary())
    const user = userEvent.setup()
    await renderApp()

    await user.selectOptions(picker('Model'), 'Trail')
    await waitForInput('Reach', 470)
    const shockMount = screen.getByRole('combobox', { name: 'Shock mount' })
    expect(optionLabels(shockMount).sort()).toEqual(['High', 'Low'])
    await user.selectOptions(shockMount, 'High')
    const high = mmValue('BB height')
    await user.selectOptions(shockMount, 'Low')
    expect(mmValue('BB height')).toBeLessThan(high - 3)
  })

  it('picks the Canyon Lux World Cup with both sliders, air springs, its chip and charts', async () => {
    stubLibrary(seedLibrary())
    const user = userEvent.setup()
    await renderApp()

    await user.selectOptions(picker('Brand'), 'Canyon')
    expect(picker('Model')).toHaveDisplayValue('Lux World Cup 2026')
    await waitForInput('Reach', 475)
    expect(picker('Size')).toHaveValue('L')

    expect(screen.getByRole('slider', { name: 'Rear travel' })).toBeInTheDocument()
    expect(screen.getByRole('slider', { name: 'Front travel' })).toBeInTheDocument()
    expect(readout(/^Rear wheel travel/)).toHaveTextContent('0 mm / 108 mm')
    expect(readout(/^Shock stroke/)).toHaveTextContent('0 / 50 mm')
    expect(readout(/^Fork travel/)).toHaveTextContent('0 / 120 mm')
    expect(screen.getByRole('combobox', { name: 'Shock spring type' })).toHaveValue('air')
    expect(screen.getByRole('combobox', { name: 'Fork spring type' })).toHaveValue('air')
    expect(screen.getByRole('figure', { name: 'Leverage ratio' })).toBeInTheDocument()
    expect(optionLabels(screen.getByRole('combobox', { name: 'Anti-squat' })).sort()).toEqual([
      'High',
      'Low',
    ])
  })

  it('picks the Rocky Mountain Altitude, whose Ride-9 positions move the BB', async () => {
    stubLibrary(seedLibrary())
    const user = userEvent.setup()
    await renderApp()

    await user.selectOptions(picker('Brand'), 'Rocky Mountain')
    expect(picker('Model')).toHaveDisplayValue('Altitude 2021')
    await waitForInput('Reach', 480)
    expect(picker('Size')).toHaveValue('L')

    expect(readout(/^Rear wheel travel/)).toHaveTextContent('0 mm / 160 mm')
    expect(readout(/^Shock stroke/)).toHaveTextContent('0 / 60 mm')
    expect(readout(/^Fork travel/)).toHaveTextContent('0 / 170 mm')
    expect(screen.getByRole('combobox', { name: 'Shock spring type' })).toHaveValue('air')

    const ride9 = screen.getByRole('combobox', { name: 'Ride-9' })
    expect(ride9).toHaveDisplayValue('5 (Neutral)')
    expect(optionLabels(ride9)).toHaveLength(9)
    const neutral = mmValue('BB height')
    await user.selectOptions(ride9, '1 (Slack)')
    const slack = mmValue('BB height')
    await user.selectOptions(ride9, '9 (Steep)')
    const steep = mmValue('BB height')
    expect(slack).toBeLessThan(neutral - 3)
    expect(steep).toBeGreaterThan(neutral + 3)
  })
})

describe('Virtual pivot', () => {
  let ctx: ReturnType<typeof recordingContext>
  let resize: (width: number, height: number) => void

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
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx.context as never)
  })

  /** Dashed lines are only drawn for the virtual pivot's axle and chain lines. */
  const dashed = () =>
    ctx.calls.some((c) => c.name === 'setLineDash' && (c.args[0] as unknown as number[]).length > 0)

  it('is off by default; the checkbox draws it, kept as rider state across a reload', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<App />)
    await screen.findByRole('img', { name: /bike/i })
    act(() => resize(800, 500))
    const toggle = screen.getByRole('checkbox', { name: 'Show virtual pivot' })
    expect(toggle).not.toBeChecked()
    expect(dashed()).toBe(false)

    await user.click(toggle)
    await vi.waitFor(() => expect(dashed()).toBe(true))
    // Moving through the travel redraws it at the new stroke.
    ctx.calls.length = 0
    fireEvent.change(screen.getByRole('slider', { name: 'Rear travel' }), {
      target: { value: '30' },
    })
    await vi.waitFor(() => expect(dashed()).toBe(true))
    unmount()

    await renderAppWithCanvas()
    expect(screen.getByRole('checkbox', { name: 'Show virtual pivot' })).toBeChecked()
  })

  it('is not offered without a rear linkage', async () => {
    const user = userEvent.setup()
    await renderApp()
    await user.selectOptions(picker('Model'), 'Hardtail')
    await waitForInput('Reach', 460)
    expect(screen.queryByRole('checkbox', { name: 'Show virtual pivot' })).not.toBeInTheDocument()
  })
})

/** A controllable `prefers-color-scheme: dark` query: set it and fire `change`. */
function stubOsTheme(dark: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  const query = {
    matches: dark,
    media: '(prefers-color-scheme: dark)',
    addEventListener: (_: 'change', listener: (event: MediaQueryListEvent) => void) =>
      listeners.add(listener),
    removeEventListener: (_: 'change', listener: (event: MediaQueryListEvent) => void) =>
      listeners.delete(listener),
  }
  vi.stubGlobal('matchMedia', () => query)
  return {
    setDark(next: boolean) {
      query.matches = next
      act(() => listeners.forEach((l) => l({ matches: next } as MediaQueryListEvent)))
    },
  }
}

describe('theme', () => {
  const html = () => document.documentElement
  const themeButton = (name: 'System' | 'Light' | 'Dark') =>
    within(screen.getByRole('group', { name: 'Theme' })).getByRole('button', { name })

  it('follows the OS by default and shows System as active', async () => {
    stubOsTheme(true)
    await renderApp()
    expect(html()).toHaveClass('dark')
    expect(themeButton('System')).toHaveAttribute('aria-pressed', 'true')
    expect(themeButton('Dark')).toHaveAttribute('aria-pressed', 'false')
  })

  it('stays light by default on a light OS', async () => {
    stubOsTheme(false)
    await renderApp()
    expect(html()).not.toHaveClass('dark')
    expect(themeButton('System')).toHaveAttribute('aria-pressed', 'true')
  })

  it('stays light by default without matchMedia', async () => {
    await renderApp()
    expect(html()).not.toHaveClass('dark')
  })

  it('forces and saves the picked theme, and System follows the OS again', async () => {
    const user = userEvent.setup()
    stubOsTheme(true)
    await renderApp()

    await user.click(themeButton('Light'))
    expect(html()).not.toHaveClass('dark')
    expect(localStorage.getItem('bike-geometry-sim:theme')).toBe('light')
    expect(themeButton('Light')).toHaveAttribute('aria-pressed', 'true')

    await user.click(themeButton('Dark'))
    expect(html()).toHaveClass('dark')
    expect(localStorage.getItem('bike-geometry-sim:theme')).toBe('dark')

    await user.click(themeButton('Light'))
    await user.click(themeButton('System'))
    expect(html()).toHaveClass('dark')
    expect(localStorage.getItem('bike-geometry-sim:theme')).toBe('system')
  })

  it('keeps the picked theme after a reload', async () => {
    const user = userEvent.setup()
    stubOsTheme(false)
    const { unmount } = render(<App />)
    await screen.findByRole('slider', { name: 'Stack' })
    await user.click(themeButton('Dark'))
    unmount()
    html().classList.remove('dark')

    await renderApp()
    expect(html()).toHaveClass('dark')
    expect(themeButton('Dark')).toHaveAttribute('aria-pressed', 'true')
  })

  it('switches with the OS on System, and ignores it on an explicit choice', async () => {
    const user = userEvent.setup()
    const os = stubOsTheme(false)
    await renderApp()

    os.setDark(true)
    expect(html()).toHaveClass('dark')
    os.setDark(false)
    expect(html()).not.toHaveClass('dark')

    await user.click(themeButton('Light'))
    os.setDark(true)
    expect(html()).not.toHaveClass('dark')
  })

  it('keeps the theme out of the saved session', async () => {
    const user = userEvent.setup()
    await renderApp()
    await user.click(themeButton('Dark'))
    expect(localStorage.getItem('bike-geometry-sim:session') ?? '').not.toMatch(/dark|theme/)
  })
})
