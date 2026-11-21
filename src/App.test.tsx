import { render, screen, within } from '@testing-library/react'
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
