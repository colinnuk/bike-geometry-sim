// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { applyTemplate, IDENTITY } from './convert'
import { ghostPoints } from './ghosts'
import {
  hasWork,
  mobility,
  outlinesOnPhoto,
  pendingOutlines,
  traceLinkage,
  traceReducer,
  traceResults,
} from './session'
import { TEMPLATES } from './templates'
import { parseTraceProject, type TraceProject } from './traceSchema'

const byId = Object.fromEntries(TEMPLATES.map((t) => [t.id, t]))
const sixBar = byId['six-bar']!

function blankProject(): TraceProject {
  const { rearAxle } = sixBar
  return {
    traceVersion: 2,
    bike: {
      brand: 'Test',
      model: 'Six',
      year: 2026,
      size: 'L',
      category: 'enduro',
      source: { url: null, notes: null },
    },
    configuration: { id: 'stock', label: 'Stock' },
    photo: null,
    calibration: { landmarks: {}, dimensions: {} },
    points: {},
    typed: {},
    provenance: {},
    constraints: [],
    outlines: [],
    geometry: {
      frame: {
        stack: 630,
        reach: 480,
        headAngle: 64,
        seatAngle: 77,
        headTubeLength: 110,
        seatTubeLength: 440,
        ...rearAxle,
      },
      fork: { axleToCrown: 580, offset: 44, travel: 170 },
      wheels: { front: { rim: '29', tyreWidth: 61 }, rear: { rim: '29', tyreWidth: 61 } },
      drivetrain: sixBar.drivetrain,
    },
  }
}

/** The six-bar picked on a trace without a photo, each ghost clicked where it shows. */
function templated(): TraceProject {
  const started = applyTemplate(blankProject(), sixBar)
  const ghosts = Object.entries(ghostPoints(started, IDENTITY))
  return { ...started, points: Object.fromEntries(ghosts.map(([name, g]) => [name, g.px])) }
}

function linkageOf(project: TraceProject) {
  const { fit } = traceResults(project)
  if (!fit?.ok) throw new Error('no fit')
  return traceLinkage(project, fit.fit.points)
}

describe('landmarks that are also linkage points', () => {
  const started = () => applyTemplate(blankProject(), sixBar)
  const { rearAxle, shock } = sixBar.topology

  it('places the rear axle from its landmark when the template is picked', () => {
    const at = { x: 10, y: 20 }
    const placed = traceReducer(blankProject(), {
      type: 'placeLandmark',
      landmark: 'rearAxle',
      at,
    })
    expect(applyTemplate(placed, sixBar).points[rearAxle]).toEqual(at)
  })

  it('moves the point with its landmark, and the landmark with its point', () => {
    const a = { x: 1, y: 2 }
    const b = { x: 3, y: 4 }
    const moved = traceReducer(started(), {
      type: 'placeLandmark',
      landmark: 'shockBodyEye',
      at: a,
    })
    expect(moved.points[shock.bodyEye]).toEqual(a)
    const back = traceReducer(moved, { type: 'placePoint', point: shock.bodyEye, at: b })
    expect(back.calibration.landmarks.shockBodyEye).toEqual(b)
    expect(back.points[shock.bodyEye]).toEqual(b)
    expect(parseTraceProject(back).ok).toBe(true)
  })

  it('removes both together, keeping the point in its bodies to place again', () => {
    const placed = traceReducer(started(), {
      type: 'placePoint',
      point: rearAxle,
      at: { x: 1, y: 2 },
    })
    const removed = traceReducer(placed, { type: 'removePoint', point: rearAxle })
    expect(removed.calibration.landmarks.rearAxle).toBeUndefined()
    expect(removed.points[rearAxle]).toBeUndefined()
    expect(removed.topology).toEqual(sixBar.topology)
    expect(parseTraceProject(removed).ok).toBe(true)
  })
})

describe('the trace session linkage', () => {
  it('counts Grübler mobility from the bodies sharing each point', () => {
    expect(mobility(sixBar.topology)).toEqual({ dof: 1, moving: 5, pivots: 7 })
    expect(mobility(byId['single-pivot']!.topology)).toEqual({ dof: 1, moving: 3, pivots: 4 })
  })

  it('has no linkage until a topology is picked', () => {
    expect(linkageOf(blankProject())).toBeNull()
  })

  it('sweeps a template traced without a photo, meeting the library rules', () => {
    const linkage = linkageOf(templated())!

    expect(linkage.problems).toEqual([])
    if (!linkage.sweep.ok) throw new Error(linkage.sweep.error.message)
    const { samples } = linkage.sweep.sweep
    expect(samples.at(-1)!.wheelTravel).toBeGreaterThan(110)
    expect(samples.every((s) => s.leverageRatio > 0)).toBe(true)
  })

  it('reports a body with no pivot to the rest as the wrong mobility', () => {
    const started = templated()
    const { topology } = started
    const broken = traceReducer(started, {
      type: 'setTopology',
      topology: {
        ...topology!,
        bodies: topology!.bodies.map((b) =>
          b.id === 'dropLink' ? { ...b, points: ['rockerDrive'] } : b,
        ),
      },
    })
    const linkage = linkageOf(broken)!

    expect(linkage.mobility.dof).toBe(3)
    expect(linkage.sweep.ok).toBe(false)
    expect(linkage.problems).toEqual([expect.stringMatching(/3 degrees of freedom/)])
  })
})

describe('the trace session outlines', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ]
  const triangle = [
    { x: 20, y: 20 },
    { x: 60, y: 20 },
    { x: 40, y: 60 },
  ]

  function outlined() {
    const withPath = traceReducer(templated(), {
      type: 'addOutline',
      body: 'frame',
      path: square,
    })
    return traceReducer(withPath, { type: 'addHole', outline: 0, ring: triangle })
  }

  it('adds an outline with a hole to a body, which the tracing schema accepts', () => {
    const project = outlined()
    expect(project.outlines).toEqual([{ body: 'frame', path: square, holes: [triangle] }])
    expect(parseTraceProject(project).ok).toBe(true)
  })

  it('moves, inserts and removes vertices on the path and on holes', () => {
    let project = outlined()
    project = traceReducer(project, {
      type: 'moveOutlineVertex',
      outline: 0,
      ring: 0,
      vertex: 2,
      at: { x: 120, y: 110 },
    })
    project = traceReducer(project, {
      type: 'insertOutlineVertex',
      outline: 0,
      ring: 1,
      index: 1,
      at: { x: 40, y: 10 },
    })
    expect(project.outlines[0]!.path[2]).toEqual({ x: 120, y: 110 })
    expect(project.outlines[0]!.holes![0]).toEqual([
      { x: 20, y: 20 },
      { x: 40, y: 10 },
      { x: 60, y: 20 },
      { x: 40, y: 60 },
    ])

    // A pinned vertex keeps its pair when moved.
    project.outlines[0]!.path[0] = {
      ...project.outlines[0]!.path[0]!,
      anchors: ['bb', 'headTubeTop'],
    }
    project = traceReducer(project, {
      type: 'moveOutlineVertex',
      outline: 0,
      ring: 0,
      vertex: 0,
      at: { x: 5, y: 5 },
    })
    expect(project.outlines[0]!.path[0]).toEqual({ x: 5, y: 5, anchors: ['bb', 'headTubeTop'] })

    project = traceReducer(project, { type: 'removeOutlineVertex', outline: 0, ring: 1, vertex: 0 })
    expect(project.outlines[0]!.holes![0]).toHaveLength(3)
    // A ring keeps at least 3 vertices.
    const same = traceReducer(project, {
      type: 'removeOutlineVertex',
      outline: 0,
      ring: 1,
      vertex: 0,
    })
    expect(same.outlines[0]!.holes![0]).toHaveLength(3)
  })

  it('removes holes and outlines', () => {
    let project = traceReducer(outlined(), { type: 'removeHole', outline: 0, hole: 0 })
    expect(project.outlines).toEqual([{ body: 'frame', path: square }])
    project = traceReducer(project, { type: 'removeOutline', outline: 0 })
    expect(project.outlines).toEqual([])
  })

  it('drops the outlines of a body removed from the topology', () => {
    const project = traceReducer(outlined(), { type: 'addOutline', body: 'rocker', path: square })
    const topology = project.topology!
    const without = traceReducer(project, {
      type: 'setTopology',
      topology: { ...topology, bodies: topology.bodies.filter((b) => b.id !== 'rocker') },
    })
    expect(without.outlines.map((o) => o.body)).toEqual(['frame'])
  })
})

describe('editing a traced project stays valid', () => {
  const typedOnly = (): TraceProject =>
    traceReducer(blankProject(), { type: 'setTyped', point: 'bb', at: { x: 0, y: 0 } })

  it('keeps a typed point that was never clicked when its value is cleared', () => {
    const project = typedOnly()
    const cleared = traceReducer(project, { type: 'setTyped', point: 'bb', at: null })
    expect(cleared).toBe(project)
    expect(parseTraceProject(cleared).ok).toBe(true)
  })

  it('sets and clears the photographed bike', () => {
    const project = blankProject()
    const photographed = { size: 'L', ...project.geometry }
    delete (photographed as Partial<typeof photographed>).drivetrain
    delete (photographed as Partial<typeof photographed>).published
    const set = traceReducer(project, { type: 'setPhotographed', geometry: photographed })
    expect(set.calibration.geometry).toEqual(photographed)
    expect(parseTraceProject(set).ok).toBe(true)
    const cleared = traceReducer(set, { type: 'setPhotographed', geometry: null })
    expect(cleared.calibration).not.toHaveProperty('geometry')
    expect(parseTraceProject(cleared).ok).toBe(true)
  })

  it('takes a removed point out of the bodies that held it', () => {
    const project = templated()
    const point = project.topology!.bodies.find((b) => b.id !== 'frame')!.points[0]!
    const removed = traceReducer(project, { type: 'removePoint', point })
    expect(removed.topology!.bodies.some((b) => b.points.includes(point))).toBe(false)
  })

  it('fits typed points while a loaded photo is still uncalibrated', () => {
    const project = traceReducer(typedOnly(), {
      type: 'setPhoto',
      photo: { url: null, filename: 'p.png', width: 100, height: 100, sha256: 'a'.repeat(64) },
    })
    const results = traceResults(project)
    expect(results.transform).toBeNull()
    expect(results.fit?.ok && results.fit.fit.points['bb']).toEqual({ x: 0, y: 0 })
  })

  it('turns photo-less clicks into typed mm and holds outlines until the photo is calibrated', () => {
    let project = templated()
    project = traceReducer(project, {
      type: 'addOutline',
      body: 'frame',
      path: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: -100 },
      ],
    })
    const before = traceResults(project)
    if (!before.fit?.ok) throw new Error('no fit')
    const held = pendingOutlines(project)

    project = traceReducer(project, {
      type: 'setPhoto',
      photo: { url: null, filename: 'p.png', width: 100, height: 100, sha256: 'a'.repeat(64) },
    })
    expect(project.points).toEqual({})
    expect(project.outlines).toEqual([])
    expect(held[0]!.rings[0]).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ])
    for (const [name, at] of Object.entries(before.fit.fit.points)) {
      expect(project.typed[name]!.x).toBeCloseTo(at.x, 6)
      expect(project.typed[name]!.y).toBeCloseTo(at.y, 6)
    }
    expect(parseTraceProject(project).ok).toBe(true)

    // At 2 mm/px with the BB at px (50, 50), the held outline lands where its mm say.
    const transform = { scale: 2, rotation: 0, translation: { x: -100, y: 100 } }
    project = traceReducer(project, {
      type: 'placeOutlines',
      outlines: outlinesOnPhoto(held, transform),
    })
    const [x, y] = [project.outlines[0]!.path[2]!.x, project.outlines[0]!.path[2]!.y]
    expect([x + 0, y + 0]).toEqual([100, 0])
  })
})

describe('whether a trace has work to lose', () => {
  const photo = { filename: 'a.png', width: 10, height: 10, sha256: 'ab', url: null }
  const p = { x: 1, y: 2 }

  it('has none when fresh, even with its geometry or calibration dimensions edited', () => {
    const fresh = blankProject()
    expect(hasWork(fresh)).toBe(false)
    const edited = traceReducer(fresh, {
      type: 'setDimension',
      dimension: 'chainstay',
      length: 440,
    })
    expect(
      hasWork(traceReducer(edited, { type: 'setBike', bike: { ...fresh.bike, size: 'XL' } })),
    ).toBe(false)
  })

  it.each<[string, (project: TraceProject) => TraceProject]>([
    ['a photo', (t) => traceReducer(t, { type: 'setPhoto', photo })],
    ['a landmark', (t) => traceReducer(t, { type: 'placeLandmark', landmark: 'bb', at: p })],
    ['a clicked point', (t) => traceReducer(t, { type: 'placePoint', point: 'a', at: p })],
    ['a typed point', (t) => ({ ...t, typed: { a: p } })],
    ['a constraint', (t) => ({ ...t, constraints: [{ a: 'a', b: 'b', length: 1, tolerance: 1 }] })],
    ['an outline', (t) => traceReducer(t, { type: 'addOutline', body: 'frame', path: [p, p, p] })],
    ['a topology', (t) => traceReducer(t, { type: 'setTopology', topology: sixBar.topology })],
  ])('has work with %s', (_, change) => {
    expect(hasWork(change(blankProject()))).toBe(true)
  })
})
