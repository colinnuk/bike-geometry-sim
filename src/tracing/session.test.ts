// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { applyTemplate } from './convert'
import { mobility, traceLinkage, traceReducer, traceResults } from './session'
import { TEMPLATES } from './templates'
import { parseTraceProject, type TraceProject } from './traceSchema'

const byId = Object.fromEntries(TEMPLATES.map((t) => [t.id, t]))
const sixBar = byId['six-bar']!

function blankProject(): TraceProject {
  const { rearAxle } = sixBar
  return {
    traceVersion: 1,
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

function linkageOf(project: TraceProject) {
  const { fit } = traceResults(project)
  if (!fit?.ok) throw new Error('no fit')
  return traceLinkage(project, fit.fit.points)
}

describe('the trace session linkage', () => {
  it('counts Grübler mobility from the bodies sharing each point', () => {
    expect(mobility(sixBar.topology)).toEqual({ dof: 1, moving: 5, pivots: 7 })
    expect(mobility(byId['single-pivot']!.topology)).toEqual({ dof: 1, moving: 1, pivots: 1 })
  })

  it('has no linkage until a topology is picked', () => {
    expect(linkageOf(blankProject())).toBeNull()
  })

  it('sweeps a template traced without a photo, meeting the library rules', () => {
    const started = applyTemplate(blankProject(), sixBar)
    if (!started.ok) throw new Error(started.error)
    const linkage = linkageOf(started.project)!

    expect(linkage.problems).toEqual([])
    if (!linkage.sweep.ok) throw new Error(linkage.sweep.error.message)
    const { samples } = linkage.sweep.sweep
    expect(samples.at(-1)!.wheelTravel).toBeGreaterThan(110)
    expect(samples.every((s) => s.leverageRatio > 0)).toBe(true)
  })

  it('reports a body with no pivot to the rest as the wrong mobility', () => {
    const started = applyTemplate(blankProject(), sixBar)
    if (!started.ok) throw new Error(started.error)
    const { topology } = started.project
    const broken = traceReducer(started.project, {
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
    const started = applyTemplate(blankProject(), sixBar)
    if (!started.ok) throw new Error(started.error)
    const withPath = traceReducer(started.project, {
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
