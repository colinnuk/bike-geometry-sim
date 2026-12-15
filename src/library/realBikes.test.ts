// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { solve } from '../geometry/solve'
import { COM_STACK_FACTOR } from '../app/appState'
import {
  antiSquat,
  chainGrowth,
  chainRuns,
  checkSuspension,
  chipCombinations,
  defaultChips,
  poseAtStroke,
  sweepSuspension,
  withChips,
} from '../suspension/kinematics'
import { exportBike } from '../tracing/convert'
import { calibrateProject } from '../tracing/fit'
import { parseTraceProject, TRACE_VERSION } from '../tracing/traceSchema'
import { virtualWorkSteps } from '../test/virtualWork'
import { FRAME_BODY, parseBikeFile, type BikeFile } from './bikeSchema'

const root = resolve(import.meta.dirname, '../..')
const json = (path: string) => JSON.parse(readFileSync(resolve(root, path), 'utf8')) as unknown

function bikeAt(path: string): BikeFile {
  const parsed = parseBikeFile(json(path))
  if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
  return parsed.bike
}

describe('committed tracing projects', () => {
  const traces = readdirSync(resolve(root, 'tracing'), { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.trace.json'))
    .map((path) => `tracing/${path.replaceAll('\\', '/')}`)

  it.each(traces)('%s is stored at the current version', (path) => {
    const stored = json(path) as { traceVersion: unknown }
    expect(stored.traceVersion).toBe(TRACE_VERSION)
    const parsed = parseTraceProject(stored)
    expect(parsed.ok && parsed.project).toEqual(stored)
  })
})

describe('Santa Cruz V10 XL', () => {
  const BIKE = 'public/bikes/santa-cruz/v10-2027/XL.json'
  const TRACE = 'tracing/santa-cruz/v10-2027/XL.trace.json'
  const bike = bikeAt(BIKE)
  const config = bike.configurations.find((c) => c.id === bike.defaultConfiguration)!
  const suspension = config.suspension!

  it('is the full-29 XL with the published mid-setting geometry', () => {
    expect([bike.brand, bike.model, bike.size, bike.category]).toEqual([
      'Santa Cruz',
      'V10',
      'XL',
      'downhill',
    ])
    expect(config.wheels.front.rim).toBe('29')
    expect(config.wheels.rear.rim).toBe('29')
    expect(config.frame).toMatchObject({
      reach: 499,
      stack: 643,
      headAngle: 62.9,
      chainstayLength: 461,
      bbDrop: 19,
    })
    const solved = solve(config)
    if (!solved.ok) throw new Error(solved.error.message)
    expect(Math.abs(solved.derived.wheelbase - 1335)).toBeLessThanOrEqual(5)
    expect(Math.abs(solved.derived.bbHeight - 353)).toBeLessThanOrEqual(5)
  })

  it('cites its sources and lists what is estimated', () => {
    expect(bike.source.url).toMatch(/^https:\/\/www\.santacruzbicycles\.com\//)
    expect(bike.source.notes).toMatch(/ASSUMPTIONS AND ESTIMATES/)
  })

  it('runs a 250x75 coil through about 208 mm (at least minTravel) with a falling leverage ratio', () => {
    expect(suspension.shock).toMatchObject({ eyeToEye: 250, stroke: 75, spring: { type: 'coil' } })
    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { samples } = result.sweep
    expect(samples.at(-1)!.wheelTravel).toBeGreaterThanOrEqual(203)
    expect(samples.at(-1)!.wheelTravel).toBeLessThanOrEqual(213)
    expect(samples[1]!.leverageRatio).toBeGreaterThan(samples.at(-2)!.leverageRatio)
  })

  it('models the lower-link and dropout chips, and every combination passes the library rules', () => {
    expect(suspension.chips?.map((c) => c.id)).toEqual(['geometry', 'rearCentre'])
    expect(chipCombinations(suspension)).toHaveLength(9)
    expect(checkSuspension(suspension, config.frame)).toEqual([])
    // The lower-link chip moves the top-out axle to the published BB drops (High 17, Low 21).
    for (const [position, bbDrop] of [
      ['high', 17],
      ['low', 21],
    ] as const) {
      const result = sweepSuspension(withChips(suspension, { geometry: position }))
      if (!result.ok) throw new Error(result.error.message)
      expect(result.sweep.samples[0]!.rearAxle.y).toBeCloseTo(bbDrop, 1)
    }
  })

  it('draws a silhouette for the frame and every moving body', () => {
    expect(suspension.outlines?.map((o) => o.body).sort()).toEqual(
      suspension.bodies.map((b) => b.id).sort(),
    )
    const frame = suspension.outlines!.find((o) => o.body === 'frame')!
    expect(frame.holes).toHaveLength(2)
  })

  it('records the provenance of every point', () => {
    expect(Object.keys(suspension.provenance ?? {}).sort()).toEqual(
      Object.keys(suspension.points).sort(),
    )
  })

  it('has a committed tracing project that calibrates and exports exactly this bike', () => {
    const parsed = parseTraceProject(json(TRACE))
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
    const project = parsed.project
    expect(project.photo?.filename).toBe('1.png')
    const calibrated = calibrateProject(project)
    if (!calibrated.ok) throw new Error(calibrated.error)
    expect(calibrated.fit.rms).toBeLessThan(8)

    const exported = exportBike(project)
    if (!exported.ok) throw new Error(exported.errors.join('\n'))
    expect(exported.warnings).toEqual([])
    expect(exported.bike).toEqual(bike)
  })

  it('warns about an outline vertex whose anchors swap as the L photo stretches to the XL', () => {
    const parsed = parseTraceProject(json(TRACE))
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
    const project = parsed.project
    // On the swingarm's stay, where rearAxle and upperLinkSwingarm are about equally near.
    const swingarm = project.outlines.find((o) => o.body === 'swingarm')!
    const at = swingarm.path.findIndex((p) => p.x === 484 && p.y === 550) + 1
    swingarm.path.splice(at, 0, { x: 458, y: 560 })

    const exported = exportBike(project)
    if (!exported.ok) throw new Error(exported.errors.join('\n'))
    expect(exported.warnings).toEqual([
      expect.stringMatching(`Outline on "swingarm": path vertices ${at} sit where`),
    ])
  })
})

// The MX (29/27.5) sizes, from the Mid table of the MY27 support page. Each is
// traced from a copy of the XL project with its own geometry typed in.
const V10_MX_SIZES = [
  {
    size: 'S',
    seatAngle: 77.8,
    headTube: 100,
    seatTube: 435,
    reach: 419,
    stack: 625,
    rearCentre: { short: 440, mid: 445, long: 451 },
    wheelbase: 1231,
    // Rear BB drop with the lower-link chip in High and Low (Mid is 1).
    chipBbDrop: { high: -1, low: 3 },
    // The shared linkage with the S's shorter rear centre gives 202 mm (noted
    // in the bike's assumptions), short of the published 208.
    minTravel: 200,
  },
  {
    size: 'M',
    seatAngle: 77.3,
    headTube: 110,
    seatTube: 445,
    reach: 454,
    stack: 634,
    rearCentre: { short: 446, mid: 451, long: 456 },
    wheelbase: 1275,
    chipBbDrop: { high: -1, low: 3 },
    minTravel: 203,
  },
  {
    size: 'L',
    seatAngle: 77.2,
    headTube: 115,
    seatTube: 455,
    reach: 474,
    stack: 638,
    rearCentre: { short: 451, mid: 456, long: 461 },
    wheelbase: 1303,
    chipBbDrop: { high: -1, low: 3 },
    minTravel: 203,
  },
] as const

describe.each(V10_MX_SIZES)('Santa Cruz V10 $size (MX)', (expected) => {
  const BIKE = `public/bikes/santa-cruz/v10-2027/${expected.size}.json`
  const TRACE = `tracing/santa-cruz/v10-2027/${expected.size}.trace.json`
  const bike = bikeAt(BIKE)
  const config = bike.configurations.find((c) => c.id === bike.defaultConfiguration)!
  const suspension = config.suspension!

  it('is the MX size with the published mid-setting geometry', () => {
    expect([bike.brand, bike.model, bike.size, bike.category]).toEqual([
      'Santa Cruz',
      'V10',
      expected.size,
      'downhill',
    ])
    expect(bike.configurations.map((c) => [c.id, c.label])).toEqual([['mx', 'MX (29/27.5)']])
    expect(config.wheels.front.rim).toBe('29')
    expect(config.wheels.rear.rim).toBe('27.5')
    expect(config.frame).toMatchObject({
      reach: expected.reach,
      stack: expected.stack,
      headAngle: 62.9,
      seatAngle: expected.seatAngle,
      headTubeLength: expected.headTube,
      seatTubeLength: expected.seatTube,
      chainstayLength: expected.rearCentre.mid,
      bbDrop: 1,
    })
    const solved = solve(config)
    if (!solved.ok) throw new Error(solved.error.message)
    expect(Math.abs(solved.derived.wheelbase - expected.wheelbase)).toBeLessThanOrEqual(5)
    expect(Math.abs(solved.derived.bbHeight - 353)).toBeLessThanOrEqual(5)
  })

  it('cites its sources and lists what is estimated', () => {
    expect(bike.source.url).toMatch(/^https:\/\/www\.santacruzbicycles\.com\//)
    expect(bike.source.notes).toMatch(/ASSUMPTIONS AND ESTIMATES/)
  })

  it('runs a 250x75 coil through about 208 mm with a falling leverage ratio', () => {
    expect(suspension.shock).toMatchObject({ eyeToEye: 250, stroke: 75, spring: { type: 'coil' } })
    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { samples } = result.sweep
    expect(samples.at(-1)!.wheelTravel).toBeGreaterThanOrEqual(expected.minTravel)
    expect(samples.at(-1)!.wheelTravel).toBeLessThanOrEqual(213)
    expect(samples[1]!.leverageRatio).toBeGreaterThan(samples.at(-2)!.leverageRatio)
  })

  it('models the lower-link and dropout chips, and every combination passes the library rules', () => {
    expect(suspension.chips?.map((c) => c.id)).toEqual(['geometry', 'rearCentre'])
    expect(chipCombinations(suspension)).toHaveLength(9)
    expect(checkSuspension(suspension, config.frame)).toEqual([])
    for (const position of ['high', 'low'] as const) {
      const result = sweepSuspension(withChips(suspension, { geometry: position }))
      if (!result.ok) throw new Error(result.error.message)
      expect(result.sweep.samples[0]!.rearAxle.y).toBeCloseTo(expected.chipBbDrop[position], 1)
    }
    const dropout = suspension.chips!.find((c) => c.id === 'rearCentre')!
    expect(dropout.positions.map((p) => p.label)).toEqual(
      (['short', 'mid', 'long'] as const).map(
        (p) => `${p[0]!.toUpperCase()}${p.slice(1)} (${expected.rearCentre[p]})`,
      ),
    )
    for (const position of ['short', 'long'] as const) {
      const result = sweepSuspension(withChips(suspension, { rearCentre: position }))
      if (!result.ok) throw new Error(result.error.message)
      const axle = result.sweep.samples[0]!.rearAxle
      expect(Math.hypot(axle.x, axle.y)).toBeCloseTo(expected.rearCentre[position], 0)
    }
  })

  it('draws a silhouette for the frame and every moving body', () => {
    expect(suspension.outlines?.map((o) => o.body).sort()).toEqual(
      suspension.bodies.map((b) => b.id).sort(),
    )
    const frame = suspension.outlines!.find((o) => o.body === 'frame')!
    expect(frame.holes).toHaveLength(2)
  })

  it('records the provenance of every point', () => {
    expect(Object.keys(suspension.provenance ?? {}).sort()).toEqual(
      Object.keys(suspension.points).sort(),
    )
  })

  it('shares the XL linkage, with only the rear axle typed for its size', () => {
    const xl = bikeAt('public/bikes/santa-cruz/v10-2027/XL.json').configurations[0]!.suspension!
    const pivots = (points: typeof xl.points) =>
      Object.entries(points).filter(([id]) => id !== 'rearAxle')
    expect(pivots(suspension.points)).toEqual(pivots(xl.points))
    const rearAxle = suspension.points.rearAxle!
    expect(rearAxle.x).toBeCloseTo(-expected.rearCentre.mid, 2)
    expect(rearAxle.y).toBe(1)
  })

  it('has a committed tracing project that calibrates and exports exactly this bike', () => {
    const parsed = parseTraceProject(json(TRACE))
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
    const project = parsed.project
    // The same photo of an L as the XL.
    expect(project.photo?.filename).toBe('1.png')
    const calibrated = calibrateProject(project)
    if (!calibrated.ok) throw new Error(calibrated.error)
    expect(calibrated.fit.rms).toBeLessThan(8)

    const exported = exportBike(project)
    if (!exported.ok) throw new Error(exported.errors.join('\n'))
    expect(exported.warnings).toEqual([])
    expect(exported.bike).toEqual(bike)
  })
})

describe('Pivot Phoenix S4', () => {
  const BIKE = 'public/bikes/pivot/phoenix-2026/S4.json'
  const TRACE = 'tracing/pivot/phoenix-2026/S4.trace.json'
  const bike = bikeAt(BIKE)
  const config = bike.configurations.find((c) => c.id === bike.defaultConfiguration)!
  const suspension = config.suspension!

  it('is the MX S4 with the published Low-setting geometry', () => {
    expect([bike.brand, bike.model, bike.size, bike.category]).toEqual([
      'Pivot',
      'Phoenix',
      'S4',
      'downhill',
    ])
    expect(bike.configurations).toHaveLength(1)
    expect(config.wheels.front.rim).toBe('29')
    expect(config.wheels.rear.rim).toBe('27.5')
    expect(config.frame).toMatchObject({
      reach: 515,
      stack: 635,
      headAngle: 62.5,
      seatAngle: 77.3,
      chainstayLength: 443,
    })
    const solved = solve(config)
    if (!solved.ok) throw new Error(solved.error.message)
    expect(Math.abs(solved.derived.wheelbase - 1333)).toBeLessThanOrEqual(5)
    expect(Math.abs(solved.derived.bbHeight - 349)).toBeLessThanOrEqual(1)
  })

  it('cites its sources and lists what is estimated', () => {
    expect(bike.source.url).toMatch(/^https:\/\/www\.pivotcycles\.com\//)
    expect(bike.source.notes).toMatch(/ASSUMPTIONS AND ESTIMATES/)
  })

  it('runs a 225x75 air shock through about 210 mm with a progressive leverage ratio', () => {
    expect(suspension.shock).toMatchObject({ eyeToEye: 225, stroke: 75, spring: { type: 'air' } })
    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { samples } = result.sweep
    expect(samples.at(-1)!.wheelTravel).toBeGreaterThanOrEqual(205)
    expect(samples.at(-1)!.wheelTravel).toBeLessThanOrEqual(215)
    expect(samples[1]!.leverageRatio).toBeGreaterThan(samples.at(-2)!.leverageRatio + 0.5)
    // A mid-high pivot: the axle moves rearward through the sag zone.
    const atSag = samples.find((s) => s.wheelTravel >= 63)!
    expect(atSag.rearAxle.x - samples[0]!.rearAxle.x).toBeLessThan(-10)
  })

  it('drives the main chain from a frame jackshaft, with little kickback', () => {
    expect(suspension.jackshaft).toMatchObject({ body: 'frame', inputTeeth: 14, outputTeeth: 18 })
    expect(suspension.drivetrain.chainring).toBe(27)
    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { samples } = result.sweep
    for (const cog of suspension.drivetrain.cogs) {
      const runs = chainRuns(suspension, samples[0]!, cog)
      expect(runs.primary).toHaveLength(2)
      expect(runs.main).toHaveLength(2)
    }
    // A frame jackshaft: the primary chain doesn't grow.
    const growth = chainGrowth(suspension, result.sweep, 16)
    expect(Math.max(...growth.map((g) => Math.abs(g.primaryGrowth)))).toBeLessThan(1e-6)
    const atSag = growth.find((g) => g.wheelTravel >= 63)!
    expect(atSag.kickback).toBeLessThan(5)
  })

  it('models the flip chip and the suspension chip, and every combination passes the library rules', () => {
    expect(suspension.chips?.map((c) => c.id)).toEqual(['geometry', 'progression'])
    expect(chipCombinations(suspension)).toHaveLength(4)
    expect(checkSuspension(suspension, config.frame)).toEqual([])
    // High raises the BB 6 mm (349 to 355): the top-out axle drops from 4 to -2.
    const high = sweepSuspension(withChips(suspension, { geometry: 'high' }))
    if (!high.ok) throw new Error(high.error.message)
    expect(high.sweep.samples[0]!.rearAxle.y).toBeCloseTo(-2, 1)
    // Linear takes about 7 points off the progression.
    const progression = (selection: Record<string, string>) => {
      const result = sweepSuspension(withChips(suspension, selection))
      if (!result.ok) throw new Error(result.error.message)
      const { samples } = result.sweep
      const [first, last] = [samples[1]!.leverageRatio, samples.at(-2)!.leverageRatio]
      return ((first - last) / first) * 100
    }
    expect(progression({}) - progression({ progression: 'linear' })).toBeCloseTo(7, 0)
  })

  it('draws a silhouette for the frame and every moving body', () => {
    expect(suspension.outlines?.map((o) => o.body).sort()).toEqual(
      suspension.bodies.map((b) => b.id).sort(),
    )
    expect(suspension.outlines!.find((o) => o.body === 'frame')!.holes).toHaveLength(1)
  })

  it('records the provenance of every point, marking the hidden links estimated', () => {
    const provenance = suspension.provenance ?? {}
    expect(Object.keys(provenance).sort()).toEqual(Object.keys(suspension.points).sort())
    for (const point of ['upperLinkFrame', 'lowerLinkFrame', 'seatstayChainstay']) {
      expect(provenance[point]!.source).toBe('estimated')
    }
  })

  it('has a committed tracing project that calibrates and exports exactly this bike', () => {
    const parsed = parseTraceProject(json(TRACE))
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
    const project = parsed.project
    expect(project.photo?.filename).toBe('2.png')
    const calibrated = calibrateProject(project)
    if (!calibrated.ok) throw new Error(calibrated.error)
    expect(calibrated.fit.rms).toBeLessThan(5)

    const exported = exportBike(project)
    if (!exported.ok) throw new Error(exported.errors.join('\n'))
    expect(exported.warnings).toEqual([])
    expect(exported.bike).toEqual(bike)
  })
})

describe('Specialized Demo 11 S5', () => {
  const BIKE = 'public/bikes/specialized/demo-11-2026/S5.json'
  const TRACE = 'tracing/specialized/demo-11-2026/S5.trace.json'
  const bike = bikeAt(BIKE)
  const config = bike.configurations.find((c) => c.id === bike.defaultConfiguration)!
  const suspension = config.suspension!

  it('is the MX S5 with the published High-setting geometry', () => {
    expect([bike.brand, bike.model, bike.size, bike.category]).toEqual([
      'Specialized',
      'Demo 11',
      'S5',
      'downhill',
    ])
    expect(bike.configurations).toHaveLength(1)
    expect(config.wheels.front.rim).toBe('29')
    expect(config.wheels.rear.rim).toBe('27.5')
    expect(config.frame).toMatchObject({
      reach: 500,
      stack: 640,
      headAngle: 62.5,
      seatAngle: 78,
      chainstayLength: 455,
    })
    const solved = solve(config)
    if (!solved.ok) throw new Error(solved.error.message)
    expect(Math.abs(solved.derived.wheelbase - 1335)).toBeLessThanOrEqual(5)
    expect(Math.abs(solved.derived.frontCentre - 880)).toBeLessThanOrEqual(5)
    expect(Math.abs(solved.derived.bbHeight - 355)).toBeLessThanOrEqual(1)
  })

  it('cites its sources and lists what is estimated', () => {
    expect(bike.source.url).toMatch(/^https:\/\/www\.specialized\.com\//)
    expect(bike.source.notes).toMatch(/ASSUMPTIONS AND ESTIMATES/)
  })

  it('runs a 250x75 coil through 200 mm with about 24% progression and a rearward-then-forward axle path', () => {
    expect(suspension.shock).toMatchObject({ eyeToEye: 250, stroke: 75, spring: { type: 'coil' } })
    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { samples } = result.sweep
    expect(samples.at(-1)!.wheelTravel).toBeCloseTo(200, 0)
    const [first, last] = [samples[1]!.leverageRatio, samples.at(-2)!.leverageRatio]
    expect(first).toBeGreaterThan(2.8)
    expect(last).toBeLessThan(2.3)
    // About 13 mm rearward at about 100 mm of travel, back near the start at bottom-out.
    const rearward = (s: (typeof samples)[number]) => s.rearAxle.x - samples[0]!.rearAxle.x
    const atHundred = samples.find((s) => s.wheelTravel >= 100)!
    expect(rearward(atHundred)).toBeLessThan(-12)
    expect(Math.abs(rearward(samples.at(-1)!))).toBeLessThan(5)
  })

  it('drives the main chain from the frame-mounted HighGear jackshaft', () => {
    expect(suspension.jackshaft).toMatchObject({ body: 'frame', inputTeeth: 18, outputTeeth: 24 })
    expect(suspension.drivetrain.chainring).toBe(26)
    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { samples } = result.sweep
    for (const cog of suspension.drivetrain.cogs) {
      const runs = chainRuns(suspension, samples[0]!, cog)
      expect(runs.primary).toHaveLength(2)
      expect(runs.main).toHaveLength(2)
    }
    const growth = chainGrowth(suspension, result.sweep, 16)
    expect(Math.max(...growth.map((g) => Math.abs(g.primaryGrowth)))).toBeLessThan(1e-6)
    expect(growth.find((g) => g.wheelTravel >= 60)!.kickback).toBeLessThan(6)
  })

  it('models the High/Low flip chip, and every combination passes the library rules', () => {
    expect(suspension.chips?.map((c) => c.id)).toEqual(['geometry'])
    expect(chipCombinations(suspension)).toHaveLength(2)
    expect(checkSuspension(suspension, config.frame)).toEqual([])
    // Low raises the top-out axle so the BB drops 7 mm (355 to 348).
    const low = sweepSuspension(withChips(suspension, { geometry: 'low' }))
    if (!low.ok) throw new Error(low.error.message)
    const axle = low.sweep.samples[0]!.rearAxle
    const solved = solve(config, { rearAxle: axle })
    if (!solved.ok) throw new Error(solved.error.message)
    expect(solved.derived.bbHeight).toBeCloseTo(348, 0)
  })

  it('draws a silhouette for the frame and every moving body', () => {
    expect(suspension.outlines?.map((o) => o.body).sort()).toEqual(
      suspension.bodies.map((b) => b.id).sort(),
    )
    expect(suspension.outlines!.find((o) => o.body === 'frame')!.holes).toHaveLength(1)
  })

  it('records the provenance of every point, marking the hidden pivots estimated', () => {
    const provenance = suspension.provenance ?? {}
    expect(Object.keys(provenance).sort()).toEqual(Object.keys(suspension.points).sort())
    for (const point of ['mainPivot', 'pullRodChainstay', 'pullRodRocker']) {
      expect(provenance[point]!.source).toBe('estimated')
    }
  })

  it('has a committed tracing project that calibrates and exports exactly this bike', () => {
    const parsed = parseTraceProject(json(TRACE))
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
    const project = parsed.project
    expect(project.photo?.filename).toBe('3.png')
    const calibrated = calibrateProject(project)
    if (!calibrated.ok) throw new Error(calibrated.error)
    expect(calibrated.fit.rms).toBeLessThan(3)

    const exported = exportBike(project)
    if (!exported.ok) throw new Error(exported.errors.join('\n'))
    expect(exported.warnings).toEqual([])
    expect(exported.bike).toEqual(bike)
  })
})

describe('RMU Nighttrain S4', () => {
  const BIKE = 'public/bikes/rmu/nighttrain-2026/S4.json'
  const TRACE = 'tracing/rmu/nighttrain-2026/S4.trace.json'
  const bike = bikeAt(BIKE)
  const config = bike.configurations.find((c) => c.id === bike.defaultConfiguration)!
  const suspension = config.suspension!

  it('is the 29 S4 with the published geometry', () => {
    expect([bike.brand, bike.model, bike.size, bike.category]).toEqual([
      'RMU',
      'Nighttrain',
      'S4',
      'enduro',
    ])
    // 29 only: RMU offers no mullet.
    expect(bike.configurations).toHaveLength(1)
    expect(config.wheels.front.rim).toBe('29')
    expect(config.wheels.rear.rim).toBe('29')
    expect(config.frame).toMatchObject({
      reach: 510,
      stack: 654,
      headAngle: 63,
      seatAngle: 77.5,
      chainstayLength: 438,
      bbDrop: 26.5,
    })
    const solved = solve(config)
    if (!solved.ok) throw new Error(solved.error.message)
    expect(Math.abs(solved.derived.wheelbase - 1316)).toBeLessThanOrEqual(5)
    expect(Math.abs(solved.derived.bbHeight - 348.5)).toBeLessThanOrEqual(5)
  })

  it('cites its sources and lists what is estimated', () => {
    expect(bike.source.url).toMatch(/^https:\/\/rmumtnculture\.com\//)
    expect(bike.source.notes).toMatch(/ASSUMPTIONS AND ESTIMATES/)
  })

  it('runs its stock 230x65 air shock through 170 mm, the axle 13 mm rearward at 40%', () => {
    expect(suspension.shock).toMatchObject({ eyeToEye: 230, stroke: 65, spring: { type: 'air' } })
    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { samples } = result.sweep
    expect(Math.abs(samples.at(-1)!.wheelTravel - 170)).toBeLessThan(1)
    const [first, last] = [samples[1]!.leverageRatio, samples.at(-2)!.leverageRatio]
    expect(first).toBeGreaterThan(last + 0.5)
    // RMU's chainstay and wheelbase both grow 13 mm at 40% travel.
    const atForty = samples.find((s) => s.wheelTravel >= 68)!
    const rearward = samples[0]!.rearAxle.x - atForty.rearAxle.x
    expect(rearward).toBeGreaterThan(12)
    expect(rearward).toBeLessThan(15)
  })

  it('drives the main chain from the dual-idler jackshaft on the lower link pivot', () => {
    expect(suspension.jackshaft).toEqual({
      point: 'lowerLinkFrame',
      body: 'frame',
      inputTeeth: 17,
      outputTeeth: 20,
    })
    expect(suspension.bodies.find((b) => b.id === 'lowerLink')!.points).toContain('lowerLinkFrame')
    // The published 27t ring and 31.75t effective ring.
    const { chainring } = suspension.drivetrain
    expect(chainring).toBe(27)
    expect(
      (chainring * suspension.jackshaft!.outputTeeth) / suspension.jackshaft!.inputTeeth,
    ).toBeCloseTo(31.75, 1)
    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { samples } = result.sweep
    for (const cog of suspension.drivetrain.cogs) {
      const runs = chainRuns(suspension, samples[0]!, cog)
      expect(runs.primary).toHaveLength(2)
      expect(runs.main).toHaveLength(2)
    }
    const growth = chainGrowth(suspension, result.sweep, 24)
    expect(Math.max(...growth.map((g) => Math.abs(g.primaryGrowth)))).toBeLessThan(1e-6)
    expect(growth.find((g) => g.wheelTravel >= 51)!.kickback).toBeLessThan(10)
  })

  it('has no chips, and passes the library rules', () => {
    expect(suspension.chips).toBeUndefined()
    expect(chipCombinations(suspension)).toHaveLength(1)
    expect(checkSuspension(suspension, config.frame)).toEqual([])
  })

  it('draws a silhouette for the frame and every moving body', () => {
    expect(suspension.outlines?.map((o) => o.body).sort()).toEqual(
      suspension.bodies.map((b) => b.id).sort(),
    )
    expect(suspension.outlines!.find((o) => o.body === 'frame')!.holes).toHaveLength(1)
  })

  it('records the provenance of every point, marking the hidden pivots estimated', () => {
    const provenance = suspension.provenance ?? {}
    expect(Object.keys(provenance).sort()).toEqual(Object.keys(suspension.points).sort())
    for (const point of ['lowerLinkChainstay', 'flexStay']) {
      expect(provenance[point]!.source).toBe('estimated')
    }
  })

  it('has a committed tracing project that calibrates and exports exactly this bike', () => {
    const parsed = parseTraceProject(json(TRACE))
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
    const project = parsed.project
    expect(project.photo?.filename).toBe('4.png')
    const calibrated = calibrateProject(project)
    if (!calibrated.ok) throw new Error(calibrated.error)
    expect(calibrated.fit.rms).toBeLessThan(5)

    const exported = exportBike(project)
    if (!exported.ok) throw new Error(exported.errors.join('\n'))
    expect(exported.warnings).toEqual([])
    expect(exported.bike).toEqual(bike)
  })
})

describe('Canyon Lux World Cup L', () => {
  const BIKE = 'public/bikes/canyon/lux-world-cup-2026/L.json'
  const TRACE = 'tracing/canyon/lux-world-cup-2026/L.trace.json'
  const bike = bikeAt(BIKE)
  const config = bike.configurations.find((c) => c.id === bike.defaultConfiguration)!
  const suspension = config.suspension!

  it('is the 29 L XC bike with the published geometry', () => {
    expect([bike.brand, bike.model, bike.year, bike.size, bike.category]).toEqual([
      'Canyon',
      'Lux World Cup',
      2026,
      'L',
      'xc',
    ])
    expect(bike.configurations).toHaveLength(1)
    expect(config.wheels.front.rim).toBe('29')
    expect(config.wheels.rear.rim).toBe('29')
    expect(config.frame).toMatchObject({
      reach: 475,
      stack: 607,
      headAngle: 66,
      seatAngle: 75.5,
      headTubeLength: 95,
      seatTubeLength: 470,
      chainstayLength: 440,
      bbDrop: 42,
    })
    expect(config.fork).toMatchObject({ travel: 120, offset: 44, spring: { type: 'air' } })
    const solved = solve(config)
    if (!solved.ok) throw new Error(solved.error.message)
    expect(Math.abs(solved.derived.wheelbase - 1216)).toBeLessThanOrEqual(5)
    // Canyon publishes no BB height: 42 mm below 29x2.4 axles.
    expect(Math.abs(solved.derived.bbHeight - 329)).toBeLessThanOrEqual(5)
  })

  it('cites its sources and lists what is estimated', () => {
    expect(bike.source.url).toMatch(/^https:\/\/www\.canyon\.com\//)
    expect(bike.source.notes).toMatch(/ASSUMPTIONS AND ESTIMATES/)
  })

  it('runs its stock 210x50 air shock through about 110 mm with a falling leverage ratio', () => {
    expect(suspension.shock).toMatchObject({ eyeToEye: 210, stroke: 50, spring: { type: 'air' } })
    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { samples } = result.sweep
    expect(Math.abs(samples.at(-1)!.wheelTravel - 110)).toBeLessThan(3)
    const [first, last] = [samples[1]!.leverageRatio, samples.at(-2)!.leverageRatio]
    expect(first).toBeGreaterThan(2.2)
    expect(first).toBeLessThan(2.5)
    expect(first).toBeGreaterThan(last * 1.05)
  })

  it('models the flex stay as a pivot and the main-pivot anti-squat chip, and passes the library rules', () => {
    const seatstay = suspension.bodies.find((b) => b.id === 'seatstay')!
    const swingarm = suspension.bodies.find((b) => b.id === 'swingarm')!
    expect(seatstay.points).toContain('flexPivot')
    expect(swingarm.points).toEqual(expect.arrayContaining(['mainPivot', 'rearAxle', 'flexPivot']))
    expect(suspension.chips?.map((c) => [c.id, c.default])).toEqual([['antiSquat', 'low']])
    expect(chipCombinations(suspension)).toHaveLength(2)
    expect(checkSuspension(suspension, config.frame)).toEqual([])
    // The chip moves only the main pivot: the same top-out axle, more anti-squat.
    const high = withChips(suspension, { antiSquat: 'high' })
    const highPosition = suspension.chips![0]!.positions.find((p) => p.id === 'high')!
    expect(Object.keys(highPosition.points)).toEqual(['mainPivot'])
    expect(high.points.mainPivot!.y).toBeGreaterThan(suspension.points.mainPivot!.y)
    const result = sweepSuspension(high)
    if (!result.ok) throw new Error(result.error.message)
    expect(result.sweep.samples[0]!.rearAxle.y).toBeCloseTo(42, 1)
  })

  it('draws a silhouette for the frame and every moving body', () => {
    expect(suspension.outlines?.map((o) => o.body).sort()).toEqual(
      suspension.bodies.map((b) => b.id).sort(),
    )
    expect(suspension.outlines!.find((o) => o.body === 'frame')!.holes).toHaveLength(1)
  })

  it('records the provenance of every point, marking the hidden and flex pivots estimated', () => {
    const provenance = suspension.provenance ?? {}
    expect(Object.keys(provenance).sort()).toEqual(Object.keys(suspension.points).sort())
    for (const point of ['rockerYoke', 'flexPivot']) {
      expect(provenance[point]!.source).toBe('estimated')
    }
  })

  it('has a committed tracing project that calibrates and exports exactly this bike', () => {
    const parsed = parseTraceProject(json(TRACE))
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
    const project = parsed.project
    expect(project.photo?.filename).toBe('6.png')
    const calibrated = calibrateProject(project)
    if (!calibrated.ok) throw new Error(calibrated.error)
    expect(calibrated.fit.rms).toBeLessThan(5)

    const exported = exportBike(project)
    if (!exported.ok) throw new Error(exported.errors.join('\n'))
    expect(exported.warnings).toEqual([])
    expect(exported.bike).toEqual(bike)
  })
})

describe('Rocky Mountain Altitude L', () => {
  const BIKE = 'public/bikes/rocky-mountain/altitude-2021/L.json'
  const TRACE = 'tracing/rocky-mountain/altitude-2021/L.trace.json'
  const bike = bikeAt(BIKE)
  const config = bike.configurations.find((c) => c.id === bike.defaultConfiguration)!
  const suspension = config.suspension!

  /** Solves the frame at one Ride-9 position: its top-out rear axle sets the BB drop. */
  function atPosition(position: string) {
    const chipped = withChips(suspension, { ride9: position })
    const result = sweepSuspension(chipped)
    if (!result.ok) throw new Error(result.error.message)
    const axle = result.sweep.samples[0]!.rearAxle
    const frame = { ...config.frame, chainstayLength: Math.hypot(axle.x, axle.y), bbDrop: axle.y }
    const solved = solve({ ...config, frame })
    if (!solved.ok) throw new Error(solved.error.message)
    return { ...solved.derived, bbDrop: axle.y, travel: result.sweep.samples.at(-1)!.wheelTravel }
  }

  it('is the 29 L enduro bike with the published Neutral geometry', () => {
    expect([bike.brand, bike.model, bike.year, bike.size, bike.category]).toEqual([
      'Rocky Mountain',
      'Altitude',
      2021,
      'L',
      'enduro',
    ])
    expect(bike.configurations).toHaveLength(1)
    expect(config.wheels.front.rim).toBe('29')
    expect(config.wheels.rear.rim).toBe('29')
    expect(config.frame).toMatchObject({
      reach: 480,
      stack: 634,
      headAngle: 65,
      seatAngle: 76,
      headTubeLength: 110,
      seatTubeLength: 445,
      chainstayLength: 437,
      bbDrop: 27,
    })
    expect(config.fork).toMatchObject({ travel: 170, offset: 44, spring: { type: 'air' } })
    expect(bike.source.notes).toMatch(/quoted here at RIDE-9 Neutral \(position 5\)/)
    const solved = solve(config)
    if (!solved.ok) throw new Error(solved.error.message)
    expect(Math.abs(solved.derived.wheelbase - 1249)).toBeLessThanOrEqual(5)
    // Rocky publishes no BB height: 27 mm below 29x2.5/2.4 axles.
    expect(Math.abs(solved.derived.bbHeight - 347)).toBeLessThanOrEqual(5)
  })

  it('cites its sources and lists what is estimated', () => {
    expect(bike.source.url).toMatch(/^https:\/\/bikes\.com\//)
    expect(bike.source.notes).toMatch(/ASSUMPTIONS AND ESTIMATES/)
    expect(bike.source.notes).toMatch(/RIDE-9 offsets are estimated/)
  })

  it('mounts its stock 230x60 air shock on the top tube and runs about 160 mm with a falling leverage ratio', () => {
    expect(suspension.shock).toMatchObject({ eyeToEye: 230, stroke: 60, spring: { type: 'air' } })
    const frame = suspension.bodies.find((b) => b.id === 'frame')!
    const rocker = suspension.bodies.find((b) => b.id === 'rocker')!
    const { bodyEye, shaftEye } = suspension.shock
    expect(frame.points).toContain(bodyEye)
    expect(rocker.points).toContain(shaftEye)
    // The frame eye sits above and ahead of the rocker, under the top tube.
    const eye = suspension.points[bodyEye]!
    for (const point of rocker.points) {
      expect(eye.x).toBeGreaterThan(suspension.points[point]!.x)
      expect(eye.y).toBeGreaterThan(suspension.points[point]!.y)
    }

    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { samples } = result.sweep
    expect(Math.abs(samples.at(-1)!.wheelTravel - 160)).toBeLessThan(5)
    const [first, last] = [samples[1]!.leverageRatio, samples.at(-2)!.leverageRatio]
    expect(first).toBeGreaterThan(2.7)
    expect(first).toBeLessThan(3.1)
    expect(first).toBeGreaterThan(last * 1.1)
  })

  it('offers the nine Ride-9 positions, all passing the library rules, from Slack to Steep', () => {
    expect(suspension.chips).toHaveLength(1)
    const [ride9] = suspension.chips!
    expect(ride9!.label).toBe('Ride-9')
    expect(ride9!.default).toBe('5')
    expect(ride9!.positions.map((p) => p.label)).toEqual([
      '1 (Slack)',
      '2',
      '3',
      '4',
      '5 (Neutral)',
      '6',
      '7',
      '8',
      '9 (Steep)',
    ])
    expect(chipCombinations(suspension)).toHaveLength(9)
    expect(checkSuspension(suspension, config.frame)).toEqual([])

    // Rocky's chart: the head angle steepens 1.1° from Slack to Steep, BB drop 27 at Neutral.
    // Head angle and BB drop move together here, so the drops spread wider than Rocky's 34 to 19.
    const positions = ride9!.positions.map((p) => atPosition(p.id))
    const drops = positions.map((p) => p.bbDrop)
    drops.slice(1).forEach((drop, i) => expect(drop).toBeLessThan(drops[i]!))
    expect(Math.abs(drops[0]! - 39)).toBeLessThan(1)
    expect(Math.abs(drops[4]! - 27)).toBeLessThan(0.5)
    expect(Math.abs(drops[8]! - 15)).toBeLessThan(1)
    const [slack, steep] = [positions[0]!, positions[8]!]
    expect(steep.bbHeight).toBeGreaterThan(slack.bbHeight + 7)
    expect(steep.effectiveHeadAngle - slack.effectiveHeadAngle).toBeCloseTo(1.1, 1)
    for (const { travel } of positions) expect(Math.abs(travel - 161)).toBeLessThan(12.5)
  })

  it('draws a silhouette for the frame and every moving body', () => {
    expect(suspension.outlines?.map((o) => o.body).sort()).toEqual(
      suspension.bodies.map((b) => b.id).sort(),
    )
    expect(suspension.outlines!.find((o) => o.body === 'frame')!.holes).toHaveLength(1)
  })

  it('records the provenance of every point, marking the hidden main pivot estimated', () => {
    const provenance = suspension.provenance ?? {}
    expect(Object.keys(provenance).sort()).toEqual(Object.keys(suspension.points).sort())
    expect(provenance.mainPivot!.source).toBe('estimated')
  })

  it('has a committed tracing project that calibrates and exports exactly this bike', () => {
    const parsed = parseTraceProject(json(TRACE))
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
    const project = parsed.project
    expect(project.photo?.filename).toBe('5.png')
    const calibrated = calibrateProject(project)
    if (!calibrated.ok) throw new Error(calibrated.error)
    expect(calibrated.fit.rms).toBeLessThan(5)

    const exported = exportBike(project)
    if (!exported.ok) throw new Error(exported.errors.join('\n'))
    expect(exported.warnings).toEqual([])
    expect(exported.bike).toEqual(bike)
  })
})

describe('Generic XC M, from the Canyon Lux layout', () => {
  const bike = bikeAt('public/bikes/generic/xc/M.json')
  const config = bike.configurations.find((c) => c.id === bike.defaultConfiguration)!
  const suspension = config.suspension!
  const lux = bikeAt('public/bikes/canyon/lux-world-cup-2026/L.json')
  const luxConfig = lux.configurations.find((c) => c.id === lux.defaultConfiguration)!
  const luxSuspension = luxConfig.suspension!

  it('is an unbranded 29 M XC bike with round geometry and a 120 mm air fork', () => {
    expect([bike.brand, bike.model, bike.year, bike.size, bike.category]).toEqual([
      'Generic',
      'XC',
      null,
      'M',
      'xc',
    ])
    expect(bike.configurations).toHaveLength(1)
    expect(config.wheels.front.rim).toBe('29')
    expect(config.wheels.rear.rim).toBe('29')
    const { reach, stack, headAngle, seatAngle } = config.frame
    for (const length of [reach, stack]) expect(length % 5).toBe(0)
    for (const angle of [headAngle, seatAngle]) expect(angle % 0.5).toBe(0)
    expect(config.fork).toMatchObject({ travel: 120, spring: { type: 'air' } })
    expect(solve(config).ok).toBe(true)
  })

  it('says it is derived from the Lux', () => {
    expect(bike.source.url).toBeNull()
    expect(bike.source.notes).toMatch(/Canyon Lux/)
  })

  it('reuses the Lux bodies and air shock, so its travel and leverage curve match', () => {
    expect(suspension.bodies).toEqual(luxSuspension.bodies)
    expect(suspension.shock).toMatchObject({ eyeToEye: 210, stroke: 50, spring: { type: 'air' } })
    const ours = sweepSuspension(suspension)
    const theirs = sweepSuspension(luxSuspension)
    if (!ours.ok) throw new Error(ours.error.message)
    if (!theirs.ok) throw new Error(theirs.error.message)
    const [a, b] = [ours.sweep.samples, theirs.sweep.samples]
    expect(a).toHaveLength(b.length)
    expect(Math.abs(a.at(-1)!.wheelTravel - b.at(-1)!.wheelTravel)).toBeLessThan(0.5)
    a.forEach((sample, i) => {
      expect(Math.abs(sample.leverageRatio - b[i]!.leverageRatio)).toBeLessThan(0.02)
      expect(
        Math.hypot(sample.rearAxle.x - b[i]!.rearAxle.x, sample.rearAxle.y - b[i]!.rearAxle.y),
      ).toBeLessThan(1)
    })
  })

  it('has no chips, and passes the library rules', () => {
    expect(suspension.chips ?? []).toEqual([])
    expect(checkSuspension(suspension, config.frame)).toEqual([])
  })

  it('draws a silhouette for the frame and every moving body', () => {
    expect(suspension.outlines?.map((o) => o.body).sort()).toEqual(
      suspension.bodies.map((b) => b.id).sort(),
    )
    expect(suspension.outlines!.find((o) => o.body === 'frame')!.holes).toHaveLength(1)
  })
})

describe('Generic Trail M, a Horst 4-bar', () => {
  const bike = bikeAt('public/bikes/generic/trail/M.json')
  const config = bike.configurations.find((c) => c.id === bike.defaultConfiguration)!
  const suspension = config.suspension!

  it('is an unbranded 29 M trail bike with a 150 mm air fork', () => {
    expect([bike.brand, bike.model, bike.year, bike.size, bike.category]).toEqual([
      'Generic',
      'Trail',
      null,
      'M',
      'trail',
    ])
    expect(bike.configurations).toHaveLength(1)
    expect(config.wheels.front.rim).toBe('29')
    expect(config.wheels.rear.rim).toBe('29')
    expect(config.fork).toMatchObject({ travel: 150, spring: { type: 'air' } })
    expect(solve(config).ok).toBe(true)
    expect(bike.source.url).toBeNull()
    expect(bike.source.notes).toMatch(/Horst/)
  })

  it('is a Horst 4-bar: the seatstay carries the axle and a rocker drives the shock', () => {
    const points = (id: string) => suspension.bodies.find((b) => b.id === id)?.points
    expect(suspension.bodies.map((b) => b.id)).toEqual(['frame', 'chainstay', 'seatstay', 'rocker'])
    expect(suspension.rearAxle).toBe('rearAxle')
    expect(points('seatstay')).toContain('rearAxle')
    expect(points('rocker')).toContain(suspension.shock.shaftEye)
    expect(points('frame')).toContain(suspension.shock.bodyEye)
    // The Horst pivot sits on the chainstay, ahead of and below the axle.
    const { horstPivot, rearAxle } = suspension.points
    expect(points('chainstay')).toContain('horstPivot')
    expect(horstPivot!.x).toBeGreaterThan(rearAxle!.x)
    expect(horstPivot!.y).toBeLessThan(rearAxle!.y)
  })

  it('runs a 210x55 air shock through about 140 mm, leverage from 2.6-2.9 with modest progression', () => {
    expect(suspension.shock).toMatchObject({ eyeToEye: 210, stroke: 55, spring: { type: 'air' } })
    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { samples } = result.sweep
    expect(samples.at(-1)!.wheelTravel).toBeGreaterThanOrEqual(135)
    expect(samples.at(-1)!.wheelTravel).toBeLessThanOrEqual(145)
    const ratios = samples.map((s) => s.leverageRatio)
    const [start, end] = [ratios[0]!, ratios.at(-1)!]
    expect(start).toBeGreaterThanOrEqual(2.6)
    expect(start).toBeLessThanOrEqual(2.9)
    const progression = ((start - end) / start) * 100
    expect(progression).toBeGreaterThanOrEqual(10)
    expect(progression).toBeLessThanOrEqual(22)
    // Never far off the 2.3-2.9 band that most modern trail bikes sit in.
    expect(Math.min(...ratios)).toBeGreaterThan(2.25)
  })

  it('keeps moderate anti-squat: about 105-155% across the cassette at a third of travel', () => {
    const result = sweepSuspension(suspension)
    if (!result.ok) throw new Error(result.error.message)
    const { sweep } = result
    // As the app charts it: fork at 20% sag, CoM from the stance at 30% rear sag.
    const stanceAt = (rearAxle: { x: number; y: number }) => {
      const solved = solve(config, { rearAxle, forkCompression: 0.2 * config.fork.travel! })
      if (!solved.ok) throw new Error(solved.error.message)
      return solved
    }
    const sag = poseAtStroke(suspension, sweep, 0.3 * suspension.shock.stroke)
    if (!sag.ok) throw new Error(sag.error.message)
    const atSag = stanceAt(sag.pose.rearAxle).derived
    const com = atSag.bbHeight + COM_STACK_FACTOR * atSag.stack
    const third = sweep.samples.at(-1)!.wheelTravel / 3
    const sample = sweep.samples.reduce((best, s) =>
      Math.abs(s.wheelTravel - third) < Math.abs(best.wheelTravel - third) ? s : best,
    )
    const solved = stanceAt(sample.rearAxle)
    const stance = {
      toStance: solved.toStance,
      rearContact: solved.points.rearContact,
      frontContact: solved.points.frontContact,
    }
    const values = suspension.drivetrain!.cogs.map((cog) =>
      antiSquat(suspension, sample, cog, stance, com)!,
    )
    expect(Math.min(...values)).toBeGreaterThan(100)
    expect(Math.max(...values)).toBeLessThan(160)
  })

  it('passes the library rules for every chip combination', () => {
    expect(suspension.chips?.map((c) => [c.id, c.default])).toEqual([['shockMount', 'high']])
    expect(chipCombinations(suspension)).toHaveLength(2)
    expect(checkSuspension(suspension, config.frame)).toEqual([])
  })

  it('draws a silhouette for the frame and every moving body', () => {
    expect(suspension.outlines?.map((o) => o.body).sort()).toEqual(
      suspension.bodies.map((b) => b.id).sort(),
    )
    expect(suspension.outlines!.find((o) => o.body === 'frame')!.holes).toHaveLength(1)
  })
})

describe('chain growth on every library bike', () => {
  // Virtual work (see virtualWorkSteps) needs every sprocket before the cog
  // on the frame: bikes with a jackshaft or an idler on a link are left out.
  const bikes = readdirSync(resolve(root, 'public/bikes'), { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => path.endsWith('.json') && path.includes('/') && !path.startsWith('generic/'))
    .flatMap((path) =>
      bikeAt(`public/bikes/${path}`).configurations.map((c) => [`${path} ${c.id}`, c] as const),
    )
    .filter(
      ([, c]) =>
        c.suspension &&
        !c.suspension.jackshaft &&
        (!c.suspension.idler || c.suspension.idler.body === FRAME_BODY),
    )

  it('covers bikes with and without a frame idler', () => {
    expect(bikes.length).toBeGreaterThan(10)
    expect(bikes.some(([, c]) => c.suspension!.idler)).toBe(true)
  })

  it.each(bikes)(
    '%s: chain growth is minus the chain line’s arm about the axle body’s instant centre × its turn',
    (_, c) => {
      const suspension = withChips(c.suspension!, defaultChips(c.suspension!))
      const result = sweepSuspension(suspension)
      if (!result.ok) throw new Error(result.error.message)
      for (const cog of [suspension.drivetrain.cogs[0]!, suspension.drivetrain.cogs.at(-1)!]) {
        const steps = virtualWorkSteps(suspension, result.sweep, cog)
        expect(steps.length).toBeGreaterThan(result.sweep.samples.length / 2)
        expect(Math.max(...steps.map((s) => s.residual))).toBeLessThan(0.02)
        // The check has teeth: a cassette fixed to the frame would be off by the cog's turn.
        const turns = steps.map((s) => s.cogTurn).sort((a, b) => a - b)
        expect(turns[turns.length >> 1]).toBeGreaterThan(0.05)
      }
    },
  )
})
