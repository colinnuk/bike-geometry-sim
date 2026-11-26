// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveOutline } from '../drawing/outline'
import { solve, type Point } from '../geometry/solve'
import { parseBikeFile, type BikeFile } from '../library/bikeSchema'
import { REFERENCE_TOLERANCE } from '../suspension/kinematics'
import { defaultAirSpring } from '../suspension/springs'
import { JACKSHAFT_BIKE } from '../test/jackshaft'
import { applyTemplate, exportBike, importBike, importFile, nominalLandmarks } from './convert'
import { landmarkTargets, toMm, toPx, type Similarity } from './fit'
import { TEMPLATES } from './templates'
import { parseTraceProject, type TraceProject } from './traceSchema'

const truth: Similarity = { scale: 0.6, rotation: -0.03, translation: { x: -700, y: 520 } }
const horst = TEMPLATES.find((t) => t.id === 'horst-4-bar')!

const geometry: TraceProject['geometry'] = {
  frame: {
    stack: 625,
    reach: 470,
    headAngle: 64.5,
    seatAngle: 77,
    headTubeLength: 110,
    seatTubeLength: 430,
    chainstayLength: horst.rearAxle.chainstayLength,
    bbDrop: horst.rearAxle.bbDrop,
  },
  fork: { axleToCrown: 580, offset: 44, travel: 160 },
  wheels: { front: { rim: '29', tyreWidth: 61 }, rear: { rim: '29', tyreWidth: 61 } },
  drivetrain: horst.drivetrain,
}

/** mm → px through the photo's true calibration. */
const px = (p: Point) => toPx(truth, p)
const dist = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y)

/** A traced Horst 4-bar: every point clicked exactly where the template puts it. */
function syntheticProject(): TraceProject {
  const targets = landmarkTargets(geometry)!
  return {
    traceVersion: 2,
    bike: {
      brand: 'Generic',
      model: 'Traced',
      year: 2026,
      size: 'M',
      category: 'trail',
      source: { url: 'https://example.com/geo', notes: null },
    },
    configuration: { id: 'standard', label: 'Standard' },
    photo: {
      url: null,
      filename: 'bike.jpg',
      width: 2400,
      height: 1600,
      sha256: 'ab'.repeat(32),
    },
    calibration: {
      landmarks: {
        bb: px(targets.bb!),
        rearAxle: px(targets.rearAxle!),
        frontAxle: px(targets.frontAxle!),
        headTubeTop: px(targets.headTubeTop!),
      },
      dimensions: {},
    },
    points: Object.fromEntries(Object.entries(horst.points).map(([n, p]) => [n, px(p)])),
    typed: {},
    provenance: { horstPivot: { source: 'photo', uncertainty: 8, note: 'Behind the rotor' } },
    constraints: [],
    topology: horst.topology,
    outlines: [
      {
        body: 'rocker',
        path: [
          { x: -70, y: 320 },
          { x: -50, y: 385 },
          { x: -140, y: 360 },
        ].map(px),
      },
      {
        body: 'frame',
        path: [
          { x: -20, y: -20 },
          { x: 480, y: 640 },
          { x: 430, y: 500 },
          { x: -60, y: 60 },
        ].map(px),
        holes: [
          [
            { x: 100, y: 200 },
            { x: 140, y: 230 },
            { x: 110, y: 240 },
          ].map(px),
        ],
      },
    ],
    geometry,
  }
}

function exported(project: TraceProject) {
  const result = exportBike(project)
  if (!result.ok) throw new Error(result.errors.join('\n'))
  return result
}

describe('exportBike', () => {
  it('exports a bike file that passes the parser and the library rules', () => {
    const { bike, warnings } = exported(syntheticProject())
    expect(parseBikeFile(bike).ok).toBe(true)
    expect(warnings).toEqual([])
    const config = bike.configurations[0]!
    expect(bike.defaultConfiguration).toBe('standard')
    expect(config.frame).toEqual(geometry.frame)
    for (const [name, p] of Object.entries(horst.points)) {
      expect(dist(config.suspension!.points[name]!, p)).toBeLessThan(0.01)
    }
    expect(config.suspension!.drivetrain).toEqual(horst.drivetrain)
  })

  it('writes the provenance', () => {
    const { bike } = exported(syntheticProject())
    expect(bike.configurations[0]!.suspension!.provenance).toEqual({
      horstPivot: { source: 'photo', uncertainty: 8, note: 'Behind the rotor' },
    })
  })

  it('anchors the pixel outlines so they resolve back to the traced shape', () => {
    const project = syntheticProject()
    const { bike } = exported(project)
    const config = bike.configurations[0]!
    const landmarks = nominalLandmarks(config)!
    project.outlines.forEach((outline, i) => {
      const resolved = resolveOutline(
        config.suspension!.outlines![i]!,
        config.suspension!.points,
        landmarks,
      )
      const want = [outline.path, ...(outline.holes ?? [])].map((ring) =>
        ring.map((p) => toMm(truth, p)),
      )
      expect(resolved).toHaveLength(want.length)
      resolved.forEach((ring, r) =>
        ring.forEach((p, v) => expect(dist(p, want[r]![v]!)).toBeLessThan(0.05)),
      )
    })
  })

  it('anchors a pinned vertex to its pair, and importing the bike keeps the pin', () => {
    const project = syntheticProject()
    const frame = project.outlines[1]!
    frame.path[1] = { ...frame.path[1]!, anchors: ['headTubeTop', 'bb'] }
    const { bike } = exported(project)
    const config = bike.configurations[0]!
    const vertex = config.suspension!.outlines![1]!.path[1]!
    expect([vertex.a, vertex.b]).toEqual(['headTubeTop', 'bb'])
    const [[at]] = resolveOutline(
      { body: 'frame', path: [vertex] },
      config.suspension!.points,
      nominalLandmarks(config)!,
    ) as [[Point]]
    expect(dist(at, toMm(truth, frame.path[1]!))).toBeLessThan(0.05)

    const reopened = importBike(bike)
    if (!reopened.ok) throw new Error(reopened.errors.join('\n'))
    const path = reopened.project.outlines[1]!.path
    expect(path.map((p) => p.anchors)).toEqual([
      undefined,
      ['headTubeTop', 'bb'],
      undefined,
      undefined,
    ])
    expect(exported(reopened.project).bike).toEqual(bike)
  })

  it('fails on a pin to an anchor the body does not have', () => {
    const project = syntheticProject()
    const rocker = project.outlines[0]!
    rocker.path[0] = { ...rocker.path[0]!, anchors: ['headTubeTop', 'bb'] }
    const result = exportBike(project)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toMatch(/Outline on "rocker"/)
  })

  it('honours typed points and distance constraints', () => {
    const project = syntheticProject()
    project.typed = { mainPivot: { x: -56, y: 66 } }
    project.constraints = [{ a: 'mainPivot', b: 'horstPivot', length: 343, tolerance: 0.1 }]
    const points = exported(project).bike.configurations[0]!.suspension!.points
    expect(points.mainPivot).toEqual({ x: -56, y: 66 })
    expect(dist(points.mainPivot!, points.horstPivot!)).toBeCloseTo(343, 0)
  })

  it('derives chainstay and BB drop from the traced rear axle, with a warning, when they disagree', () => {
    const project = syntheticProject()
    const axle = horst.points.rearAxle!
    project.points.rearAxle = px({ x: axle.x - 4, y: axle.y + 3 })
    const { bike, warnings } = exported(project)
    const { frame, suspension } = bike.configurations[0]!
    expect(frame.chainstayLength).toBeCloseTo(439, 0)
    expect(frame.bbDrop).toBeCloseTo(33, 0)
    expect(warnings.join('\n')).toMatch(/chainstayLength 435 → 439/)
    expect(warnings.join('\n')).toMatch(/bbDrop 30 → 33/)

    // The library's rear-axle rule holds in the output.
    const traced = suspension!.points.rearAxle!
    const expected = {
      x: -Math.sqrt(frame.chainstayLength ** 2 - frame.bbDrop ** 2),
      y: frame.bbDrop,
    }
    expect(dist(traced, expected)).toBeLessThanOrEqual(REFERENCE_TOLERANCE)
  })

  it('stretches outlines traced on a photo of another size onto the traced bike', () => {
    // The photo shows a smaller size with a 27.5" rear wheel; the rear end's pivots are shared.
    const photographed = {
      frame: { ...geometry.frame, reach: 445, stack: 615, chainstayLength: 430, bbDrop: 12 },
      fork: geometry.fork,
      wheels: { ...geometry.wheels, rear: { rim: '27.5' as const, tyreWidth: 61 } },
    }
    const shown = landmarkTargets(photographed)!
    const shownTop = nominalLandmarks(photographed)!.headTubeTop
    const project = syntheticProject()
    project.calibration = {
      landmarks: {
        bb: px(shown.bb!),
        rearAxle: px(shown.rearAxle!),
        frontAxle: px(shown.frontAxle!),
      },
      dimensions: {},
      geometry: photographed,
    }
    // The traced bike's axle is typed; the photo's is somewhere else.
    delete project.points.rearAxle
    project.typed = { rearAxle: horst.points.rearAxle! }
    const midway = (p: Point, q: Point) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 })
    project.outlines = [
      { body: 'frame', path: [shown.bb!, shownTop, midway(shown.bb!, shownTop)].map(px) },
      {
        body: 'seatstay',
        path: [shown.rearAxle!, horst.points.seatstayPivot!, horst.points.horstPivot!].map(px),
      },
    ]

    const { bike, warnings } = exported(project)
    expect(warnings).toEqual([])
    const config = bike.configurations[0]!
    const [frame, seatstay] = config
      .suspension!.outlines!.map((o) =>
        resolveOutline(o, config.suspension!.points, nominalLandmarks(config)!),
      )
      .map(([path]) => path!)
    const tracedTop = nominalLandmarks(geometry)!.headTubeTop
    expect(dist(frame![0]!, { x: 0, y: 0 })).toBeLessThan(0.05)
    expect(dist(frame![1]!, tracedTop)).toBeLessThan(0.05)
    expect(dist(seatstay![0]!, horst.points.rearAxle!)).toBeLessThan(0.05)
    expect(dist(seatstay![1]!, horst.points.seatstayPivot!)).toBeLessThan(0.05)

    // Re-opened from the bike file, it exports the same outlines.
    const reopened = importBike(bike)
    if (!reopened.ok) throw new Error(reopened.errors.join('\n'))
    expect(exported(reopened.project).bike).toEqual(bike)
  })

  it('warns, without failing, when the linkage breaks a library rule', () => {
    const project = syntheticProject()
    project.topology = { ...horst.topology, shock: { ...horst.topology.shock, eyeToEye: 230 } }
    const result = exportBike(project)
    expect(result.ok).toBe(true)
    expect(result.warnings.join('\n')).toMatch(/eyeToEye 230/)
  })

  it('fails with the calibration error when clicks cannot be mapped to mm', () => {
    const project = syntheticProject()
    project.calibration.landmarks = { bb: project.calibration.landmarks.bb! }
    const result = exportBike(project)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toMatch(/at least 2 landmarks/)
  })

  it('fails with the parser errors for an invalid topology', () => {
    const project = syntheticProject()
    project.topology = { ...horst.topology, caliperBody: 'nowhere' }
    const result = exportBike(project)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join('\n')).toMatch(/caliperBody: Unknown body "nowhere"/)
  })

  it('exports a bike with no suspension before a topology is picked', () => {
    const project = syntheticProject()
    delete project.topology
    project.outlines = []
    const { bike } = exported(project)
    expect(bike.configurations[0]!.suspension).toBeUndefined()
  })
})

describe('importBike', () => {
  it('round-trips a project through a bike file: points and outlines within tolerance', () => {
    const project = syntheticProject()
    const { bike } = exported(project)
    const reopened = importBike(bike)
    if (!reopened.ok) throw new Error(reopened.errors.join('\n'))
    const back = reopened.project
    expect(parseTraceProject(back).ok).toBe(true)
    expect(back.photo).toBeNull()
    expect(back.points).toEqual({})
    expect(back.provenance).toEqual(project.provenance)
    expect(back.topology).toEqual(project.topology)
    for (const [name, p] of Object.entries(project.points)) {
      expect(dist(back.typed[name]!, toMm(truth, p))).toBeLessThan(0.01)
    }
    // Without a photo, pixels are mm with y down.
    back.outlines.forEach((outline, i) => {
      const original = project.outlines[i]!
      expect(outline.body).toBe(original.body)
      outline.path.forEach((p, v) => {
        const want = toMm(truth, original.path[v]!)
        expect(dist({ x: p.x, y: -p.y }, want)).toBeLessThan(0.05)
      })
      expect(outline.holes?.length).toBe(original.holes?.length)
    })

    // And straight back out again, to the same bike.
    expect(exported(back).bike).toEqual(bike)
  })

  it('opens the chosen configuration, or the default', () => {
    // A 29er (the default) and a mullet of the same frame.
    const [standard] = JACKSHAFT_BIKE.configurations
    const bike: BikeFile = {
      ...JACKSHAFT_BIKE,
      defaultConfiguration: standard!.id,
      configurations: [
        standard!,
        {
          ...standard!,
          id: 'mullet',
          label: 'Mullet',
          wheels: { ...standard!.wheels, rear: { ...standard!.wheels.rear, rim: '27.5' } },
        },
      ],
    }
    const byDefault = importBike(bike)
    const mullet = importBike(bike, 'mullet')
    if (!byDefault.ok || !mullet.ok) throw new Error('import failed')
    expect(byDefault.project.configuration.id).toBe(bike.defaultConfiguration)
    expect(mullet.project.geometry.wheels.rear.rim).toBe('27.5')
    expect(importBike(bike, 'nope').ok).toBe(false)
  })

  it.each(
    libraryBikes().flatMap(([path, bike]) =>
      bike.configurations.map((c) => [path, c.id, bike] as const),
    ),
  )('importing %s (%s) then exporting it reproduces that configuration', (_, id, bike) => {
    const opened = importBike(bike, id)
    if (!opened.ok) throw new Error(opened.errors.join('\n'))
    const { bike: out, warnings } = exported(opened.project)
    expect(warnings).toEqual([])
    expect(out).toEqual({
      ...bike,
      defaultConfiguration: id,
      configurations: [bike.configurations.find((c) => c.id === id)],
    })
  })
})

describe('importFile', () => {
  it('re-opens a tracing project exactly', () => {
    const project = syntheticProject()
    const json = JSON.parse(JSON.stringify(project)) as unknown
    const opened = importFile(json)
    if (!opened.ok) throw new Error(opened.errors.join('\n'))
    expect(opened.kind).toBe('trace')
    expect(opened.project).toEqual(project)
  })

  it('opens a bike file as a project', () => {
    const { bike } = exported(syntheticProject())
    const opened = importFile(JSON.parse(JSON.stringify(bike)))
    if (!opened.ok) throw new Error(opened.errors.join('\n'))
    expect(opened.kind).toBe('bike')
    expect(opened.project.photo).toBeNull()
  })

  it('reports why an unrecognised file is rejected', () => {
    const opened = importFile({ hello: 'world' })
    expect(opened.ok).toBe(false)
    const bad = importFile({ traceVersion: 1 })
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.errors.length).toBeGreaterThan(0)
  })
})

describe('applyTemplate', () => {
  it('sets the topology and template id only, before the photo is calibrated', () => {
    const project = syntheticProject()
    delete project.topology
    const kept = { x: 1, y: 2 }
    project.points = { mainPivot: kept }
    project.outlines = []
    project.calibration.landmarks = { bb: project.calibration.landmarks.bb! }
    const single = TEMPLATES.find((t) => t.id === 'single-pivot')!
    const applied = applyTemplate(project, single)
    expect(applied.topology).toEqual(single.topology)
    expect(applied.templateId).toBe('single-pivot')
    expect(applied.points).toEqual({ mainPivot: kept })
    expect(applied.typed).toEqual({})
    expect(applied.geometry.drivetrain).toEqual(project.geometry.drivetrain)
  })

  it('starts an existing linkage again, clearing its points, typed values and constraints', () => {
    const project = syntheticProject()
    project.typed = { mainPivot: { x: 1, y: 2 } }
    project.constraints = [{ a: 'mainPivot', b: 'rearAxle', length: 400, tolerance: 1 }]
    const applied = applyTemplate(project, horst)
    // Bar the rear axle, placed again from its calibration landmark.
    const rearAxle = project.calibration.landmarks.rearAxle!
    expect(applied.points).toEqual({ rearAxle })
    expect(applied.typed).toEqual({})
    expect(Object.keys(applied.provenance)).toEqual(['rearAxle'])
    expect(applied.constraints).toEqual([])
    expect(applied.calibration).toEqual(project.calibration)
  })

  it('remembers the template picked, through a saved and re-opened project', () => {
    const applied = applyTemplate(syntheticProject(), horst)
    expect(applied.templateId).toBe('horst-4-bar')
    const reopened = importFile(JSON.parse(JSON.stringify(applied)))
    expect(reopened.ok && reopened.project.templateId).toBe('horst-4-bar')
  })
})

describe('exporting a fork whose travel outgrew its air spring', () => {
  it('uses the default chamber for the travel, saying so', () => {
    const project = syntheticProject()
    const travel = project.geometry.fork.travel ?? 160
    project.geometry.fork = {
      ...project.geometry.fork,
      travel,
      // Sized for 40 mm less travel, as when the travel is raised after.
      spring: defaultAirSpring('fork', travel - 40),
    }
    const result = exportBike(project)
    if (!result.ok) throw new Error(result.errors.join('\n'))
    expect(result.bike.configurations[0]!.fork.spring).toEqual(defaultAirSpring('fork', travel))
    expect(result.warnings.join('\n')).toMatch(/Fork: the air spring's chamber is too small/)
  })
})

describe('exporting a bike file from a template', () => {
  it('fails naming the template points not yet placed, and exports once they are', () => {
    const project = syntheticProject()
    project.outlines = []
    project.provenance = {}
    // A first pick, so the points placed before it are kept.
    delete project.topology
    const { horstPivot, rockerPivot, ...placed } = project.points
    const started = applyTemplate({ ...project, points: placed }, horst)

    const result = exportBike(started)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.unplaced).toEqual(['horstPivot', 'rockerPivot'])
    expect(result.errors.join('\n')).toMatch(/horstPivot, rockerPivot/)

    const typed = { ...started, typed: { horstPivot: toMm(truth, horstPivot!) } }
    expect(exportBike({ ...typed, points: { ...placed, rockerPivot: rockerPivot! } }).ok).toBe(true)
  })
})

function libraryBikes(): [string, BikeFile][] {
  const root = resolve(__dirname, '../../public/bikes')
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.json') && e.name !== 'index.json')
    .map((e) => {
      const path = join(e.parentPath, e.name)
      const parsed = parseBikeFile(JSON.parse(readFileSync(path, 'utf8')))
      if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
      return [path.slice(root.length + 1).replaceAll('\\', '/'), parsed.bike]
    })
}

// Keep `solve` honest: the synthetic geometry must itself solve.
it('the synthetic geometry solves', () => expect(solve(geometry).ok).toBe(true))
