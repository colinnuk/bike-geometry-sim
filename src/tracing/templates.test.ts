// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { BikeFile } from '../library/bikeSchema'
import { checkSuspension, sweepSuspension } from '../suspension/kinematics'
import { TEMPLATES, templateSuspension } from './templates'

describe('topology templates', () => {
  it('offers flex-stay and plain single pivots, Horst 4-bar, short-link, 6-bar, high-pivot + idler and jackshaft', () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual([
      'single-pivot',
      'plain-single-pivot',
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
      // A plausible amount of rear wheel travel for a 29er, from XC to downhill.
      expect(samples.at(-1)!.wheelTravel).toBeGreaterThan(100)
      expect(samples.at(-1)!.wheelTravel).toBeLessThan(230)
      expect(checkSuspension(suspension, template.rearAxle)).toEqual([])
    },
  )

  it.each(TEMPLATES.map((t) => [t.label, t] as const))(
    '%s describes every one of its points, and nothing else',
    (_, template) => {
      expect(Object.keys(template.pointDescriptions).sort()).toEqual(
        Object.keys(template.points).sort(),
      )
      for (const description of Object.values(template.pointDescriptions))
        expect(description.trim()).not.toBe('')
    },
  )

  it('models the idler and the jackshaft where the name says so', () => {
    const byId = Object.fromEntries(TEMPLATES.map((t) => [t.id, t]))
    expect(byId['high-pivot-idler']!.topology.idler).toBeDefined()
    expect(byId['jackshaft']!.topology.jackshaft).toBeDefined()
  })

  /** Checks the template matches a committed seed's topology, points, drivetrain and axle. */
  function expectSeededFrom(id: string, seed: string) {
    const template = TEMPLATES.find((t) => t.id === id)!
    const bike = JSON.parse(
      readFileSync(resolve(import.meta.dirname, `../../public/bikes/${seed}`), 'utf8'),
    ) as BikeFile
    const config = bike.configurations.find((c) => c.id === bike.defaultConfiguration)!
    const { bodies, shock, rearAxle, caliperBody, points, drivetrain } = config.suspension!
    expect(template.topology).toEqual({
      bodies,
      shock: {
        bodyEye: shock.bodyEye,
        shaftEye: shock.shaftEye,
        eyeToEye: shock.eyeToEye,
        stroke: shock.stroke,
      },
      rearAxle,
      caliperBody,
    })
    expect(template.points).toEqual(points)
    expect(template.drivetrain).toEqual(drivetrain)
    expect(template.rearAxle).toEqual({
      chainstayLength: config.frame.chainstayLength,
      bbDrop: config.frame.bbDrop,
    })
    return template
  }

  it('starts the single pivot from the generic XC: a flex stay with a rocker-guided shock', () => {
    const single = expectSeededFrom('single-pivot', 'generic/xc/M.json')
    expect(single.description).toMatch(/flex/i)
    expect(single.description).toMatch(/rocker/i)
  })

  it('keeps a plain single pivot: one swingarm driving the shock directly', () => {
    const plain = TEMPLATES.find((t) => t.id === 'plain-single-pivot')!
    expect(plain.label).toBe('Single pivot')
    expect(plain.topology.bodies.map((b) => b.id)).toEqual(['frame', 'swingarm'])
    expect(plain.topology.shock.shaftEye).toBe('shockSwingarmEye')
    expect(plain.topology.bodies.find((b) => b.id === 'swingarm')!.points).toContain(
      plain.topology.shock.shaftEye,
    )
  })

  it('starts the Horst 4-bar from the generic Trail', () => {
    const horst = expectSeededFrom('horst-4-bar', 'generic/trail/M.json')
    expect(horst.description).toMatch(/trail/i)
  })
})
