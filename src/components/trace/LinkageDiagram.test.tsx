import { render, screen } from '@testing-library/react'
import { TEMPLATES } from '../../tracing/templates'
import LinkageDiagram from './LinkageDiagram'

const template = TEMPLATES.find((t) => t.id === 'single-pivot')!

function diagram() {
  return screen.getByRole('img', { name: 'mainPivot in the Single pivot (flex stay) linkage' })
}

describe('LinkageDiagram', () => {
  it('draws one line group per body and one dot per point', () => {
    render(<LinkageDiagram template={template} highlight="mainPivot" />)

    const bodies = diagram().querySelectorAll('[data-body]')
    expect([...bodies].map((b) => b.getAttribute('data-body'))).toEqual(
      template.topology.bodies.map((b) => b.id),
    )
    // The seatstay joins its four points in order: three lines.
    const seatstay = diagram().querySelector('[data-body="seatstay"]')!
    expect(seatstay.querySelectorAll('line')).toHaveLength(3)
    const dots = diagram().querySelectorAll('circle[data-point]')
    expect([...dots].map((d) => d.getAttribute('data-point'))).toEqual(Object.keys(template.points))
  })

  it('draws the template positions with y flipped down', () => {
    render(<LinkageDiagram template={template} highlight="mainPivot" />)

    const dot = (name: string) => diagram().querySelector(`circle[data-point="${name}"]`)!
    // The shock's frame eye is above and in front of the rear axle.
    expect(Number(dot('shockFrameEye').getAttribute('cx'))).toBeGreaterThan(
      Number(dot('rearAxle').getAttribute('cx')),
    )
    expect(Number(dot('shockFrameEye').getAttribute('cy'))).toBeLessThan(
      Number(dot('rearAxle').getAttribute('cy')),
    )
  })

  it('highlights only the chosen point', () => {
    render(<LinkageDiagram template={template} highlight="mainPivot" />)

    const highlighted = diagram().querySelectorAll('circle[data-highlighted="true"]')
    expect([...highlighted].map((d) => d.getAttribute('data-point'))).toEqual(['mainPivot'])
    const main = diagram().querySelector('circle[data-point="mainPivot"]')!
    const other = diagram().querySelector('circle[data-point="rearAxle"]')!
    expect(main.getAttribute('fill')).not.toBe(other.getAttribute('fill'))
    expect(Number(main.getAttribute('r'))).toBeGreaterThan(Number(other.getAttribute('r')))
  })
})
