import { render, screen, within } from '@testing-library/react'
import type { Derived } from '../geometry/solve'
import DerivedPanel from './DerivedPanel'

const base: Derived = {
  wheelbase: 1200.4,
  frontCentre: 780.6,
  trail: 120.5,
  bbHeight: 340.49,
  effectiveTopTube: 600,
  headAngle: 64.5,
  seatAngle: 77,
  effectiveHeadAngle: 64.5,
  effectiveSeatAngle: 77,
  reach: 470,
  stack: 625,
  nominalReach: 470,
  nominalStack: 625,
  chainstayLength: 435.2,
  bbDrop: 29.6,
}

function value(label: string) {
  const panel = screen.getByRole('region', { name: /derived geometry/i })
  return within(panel).getByText(label).nextElementSibling
}

describe('DerivedPanel', () => {
  it('rounds lengths to whole millimetres', () => {
    render(<DerivedPanel derived={base} />)

    expect(value('Wheelbase')).toHaveTextContent('1200 mm')
    expect(value('Front centre')).toHaveTextContent('781 mm')
    expect(value('BB height')).toHaveTextContent('340 mm')
  })

  it('shows effective angles next to nominal ones when they differ by ≥ 0.1°', () => {
    render(
      <DerivedPanel derived={{ ...base, effectiveHeadAngle: 63.6, effectiveSeatAngle: 76.1 }} />,
    )

    expect(value('Head angle')).toHaveTextContent('64.5°')
    expect(value('Head angle')).toHaveTextContent(/effective 63\.6°/i)
    expect(value('Seat angle')).toHaveTextContent(/effective 76\.1°/i)
  })

  it('hides effective angles that differ by less than 0.1°', () => {
    render(<DerivedPanel derived={{ ...base, effectiveHeadAngle: 64.45 }} />)

    expect(value('Head angle')).not.toHaveTextContent(/effective/i)
  })

  it('shows effective reach and stack next to nominal ones when they differ by ≥ 1 mm', () => {
    render(<DerivedPanel derived={{ ...base, reach: 458.6, stack: 634 }} />)

    expect(value('Reach')).toHaveTextContent(/470 mm\s*\(effective 459 mm\)/)
    expect(value('Stack')).toHaveTextContent(/625 mm\s*\(effective 634 mm\)/)
  })

  it('hides effective reach and stack that differ by less than 1 mm', () => {
    render(<DerivedPanel derived={{ ...base, reach: 470.6, stack: 624.2 }} />)

    expect(value('Reach')).toHaveTextContent('470 mm')
    expect(value('Reach')).not.toHaveTextContent(/effective/i)
    expect(value('Stack')).not.toHaveTextContent(/effective/i)
  })

  it('shows the chainstay length and BB drop', () => {
    render(<DerivedPanel derived={base} />)

    expect(value('Chainstay')).toHaveTextContent('435 mm')
    expect(value('BB drop')).toHaveTextContent('30 mm')
  })
})
