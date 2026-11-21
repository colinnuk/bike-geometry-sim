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
})
