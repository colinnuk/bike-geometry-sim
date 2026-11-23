// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { checkSuspension, sweepSuspension } from '../suspension/kinematics'
import { TEMPLATES, templateSuspension } from './templates'

describe('topology templates', () => {
  it('offers single pivot, Horst 4-bar, short-link, 6-bar, high-pivot + idler and jackshaft', () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual([
      'single-pivot',
      'horst-4-bar',
      'short-link',
      'six-bar',
      'high-pivot-idler',
      'jackshaft',
    ])
  })

  it.each(TEMPLATES.map((t) => [t.label, t] as const))(
    '%s assembles, sweeps and meets the library rules',
    (_, template) => {
      const suspension = templateSuspension(template)
      const result = sweepSuspension(suspension)
      if (!result.ok) throw new Error(result.error.message)
      const { samples } = result.sweep
      // A plausible amount of rear wheel travel for a 29er.
      expect(samples.at(-1)!.wheelTravel).toBeGreaterThan(110)
      expect(samples.at(-1)!.wheelTravel).toBeLessThan(230)
      expect(checkSuspension(suspension, template.rearAxle)).toEqual([])
    },
  )

  it('models the idler and the jackshaft where the name says so', () => {
    const byId = Object.fromEntries(TEMPLATES.map((t) => [t.id, t]))
    expect(byId['high-pivot-idler']!.topology.idler).toBeDefined()
    expect(byId['jackshaft']!.topology.jackshaft).toBeDefined()
    expect(byId['single-pivot']!.topology.bodies).toHaveLength(2)
  })
})
