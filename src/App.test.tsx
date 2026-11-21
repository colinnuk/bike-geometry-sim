import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'

function derivedValue(label: string) {
  const panel = screen.getByRole('region', { name: /derived geometry/i })
  return within(panel).getByText(label).nextElementSibling
}

describe('Derived panel', () => {
  it('shows the generic trail bike derived values with units', () => {
    render(<App />)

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

  it('hides effective angles when the bike is barely pitched', () => {
    render(<App />)

    expect(derivedValue('Head angle')).not.toHaveTextContent(/effective/i)
    expect(derivedValue('Seat angle')).not.toHaveTextContent(/effective/i)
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
    ['Chainstay', '435'],
    ['BB drop', '30'],
    ['Axle to crown', '571'],
    ['Fork offset', '44'],
    ['Front tyre width', '61'],
    ['Rear tyre width', '61'],
  ]

  it.each(inputs)(
    'has a %s slider and number field holding the trail bike value',
    (name, value) => {
      render(<App />)

      expect(screen.getByRole('slider', { name })).toHaveValue(value)
      expect(screen.getByRole('spinbutton', { name })).toHaveValue(Number(value))
    },
  )

  it('has a rim select for each wheel', () => {
    render(<App />)

    expect(screen.getByRole('combobox', { name: 'Front rim' })).toHaveValue('29')
    expect(screen.getByRole('combobox', { name: 'Rear rim' })).toHaveValue('29')
  })

  it('slackening the head angle with the slider lengthens trail and wheelbase live', () => {
    render(<App />)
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
    render(<App />)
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
    render(<App />)
    const headAngle = screen.getByRole('spinbutton', { name: 'Head angle' })
    const chainstay = screen.getByRole('spinbutton', { name: 'Chainstay' })

    await user.clear(headAngle)
    await user.type(headAngle, '80{Enter}')
    await user.clear(chainstay)
    await user.type(chainstay, '441.6')
    await user.tab()

    expect(headAngle).toHaveValue(75)
    expect(derivedValue('Head angle')).toHaveTextContent('75.0°')
    expect(chainstay).toHaveValue(442)
    expect(screen.getByRole('slider', { name: 'Chainstay' })).toHaveValue('442')
  })

  it('rounds head angle to 0.1° steps', async () => {
    const user = userEvent.setup()
    render(<App />)
    const headAngle = screen.getByRole('spinbutton', { name: 'Head angle' })

    await user.clear(headAngle)
    await user.type(headAngle, '65.26{Enter}')

    expect(headAngle).toHaveValue(65.3)
  })

  it('reverts an emptied number field to the current value', async () => {
    const user = userEvent.setup()
    render(<App />)
    const reach = screen.getByRole('spinbutton', { name: 'Reach' })

    await user.clear(reach)
    await user.tab()

    expect(reach).toHaveValue(470)
  })

  it('a 27.5" rear wheel (mullet) slackens the effective head angle', async () => {
    const user = userEvent.setup()
    render(<App />)

    await user.selectOptions(screen.getByRole('combobox', { name: 'Rear rim' }), '27.5')

    // Rear axle drops 19 mm over a ~1.24 m wheelbase: ~0.9° of pitch.
    expect(derivedValue('Head angle')).toHaveTextContent(/64\.5°\s*\(effective 63\.6°\)/)
  })
})

describe('App shell', () => {
  it('renders a controls sidebar and a canvas region', () => {
    render(<App />)

    expect(screen.getByRole('complementary', { name: /bike controls/i })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: /bike drawing/i })).toBeInTheDocument()
  })

  it('shows the app title', () => {
    render(<App />)

    expect(
      screen.getByRole('heading', { level: 1, name: /bike geometry sim/i }),
    ).toBeInTheDocument()
  })
})
