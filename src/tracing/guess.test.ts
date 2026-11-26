// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Point } from '../geometry/solve'
import { FRAME_BODY } from '../library/bikeSchema'
import { applyTemplate, exportBike, IDENTITY } from './convert'
import { landmarkTargets, toMm, toPx, type Similarity } from './fit'
import { guessOutlines } from './guess'
import { traceReducer } from './session'
import { TEMPLATES, type TopologyTemplate } from './templates'
import { parseTraceProject, type TraceProject } from './traceSchema'

const truth: Similarity = { scale: 0.6, rotation: -0.03, translation: { x: -700, y: 520 } }
const horst = TEMPLATES.find((t) => t.id === 'horst-4-bar')!

function geometryFor(template: TopologyTemplate): TraceProject['geometry'] {
  return {
    frame: {
      stack: 625,
      reach: 470,
      headAngle: 64.5,
      seatAngle: 77,
      headTubeLength: 110,
      seatTubeLength: 430,
      chainstayLength: template.rearAxle.chainstayLength,
      bbDrop: template.rearAxle.bbDrop,
    },
    fork: { axleToCrown: 580, offset: 44, travel: 160 },
    wheels: { front: { rim: '29', tyreWidth: 61 }, rear: { rim: '29', tyreWidth: 61 } },
    drivetrain: template.drivetrain,
  }
}

/** A project with no topology yet: photographed through `truth`, or with no photo. */
function blankProject(template: TopologyTemplate, photo: boolean): TraceProject {
  const geometry = geometryFor(template)
  const targets = landmarkTargets(geometry)!
  const px = (p: Point) => toPx(truth, p)
  return {
    traceVersion: 1,
    bike: {
      brand: 'Generic',
      model: 'Traced',
      year: 2026,
      size: 'M',
      category: 'trail',
      source: { url: 'https://example.com/geo', notes: null },
    },
    configuration: { id: 'standard', label: 'Standard' },
    photo: photo
      ? { url: null, filename: 'bike.jpg', width: 2400, height: 1600, sha256: 'ab'.repeat(32) }
      : null,
    calibration: {
      landmarks: photo
        ? {
            bb: px(targets.bb!),
            rearAxle: px(targets.rearAxle!),
            frontAxle: px(targets.frontAxle!),
            headTubeTop: px(targets.headTubeTop!),
          }
        : {},
      dimensions: {},
    },
    points: {},
    typed: {},
    provenance: {},
    constraints: [],
    outlines: [],
    geometry,
  }
}

/** A project started on `template`. */
function traced(template: TopologyTemplate, photo = true): TraceProject {
  const applied = applyTemplate(blankProject(template, photo), template)
  if (!applied.ok) throw new Error(applied.error)
  return applied.project
}

function guessed(project: TraceProject) {
  const result = guessOutlines(project)
  if (!result.ok) throw new Error(result.reason)
  return result.outlines
}

const links = (project: TraceProject) =>
  project.topology!.bodies.map((b) => b.id).filter((id) => id !== FRAME_BODY)

/** Twice the signed area of a ring; its sign is the winding. */
function cross(o: Point, a: Point, b: Point) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

describe('guessOutlines', () => {
  it('gives one outline to each link without one', () => {
    const project = traced(horst)
    const outlines = guessed(project)
    expect(outlines.map((o) => o.body)).toEqual(links(project))
  })

  it('leaves bodies that already have an outline alone', () => {
    const project = traced(horst)
    const [first, ...rest] = guessed(project)
    const outlines = guessed({ ...project, outlines: [first!] })
    expect(outlines).toEqual(rest)
  })

  it('pads each link by a margin, as one convex ring of 3 to 30 vertices', () => {
    const project = traced(horst)
    for (const outline of guessed(project)) {
      expect(outline.holes).toBeUndefined()
      const ring = outline.path.map((p) => toMm(truth, p))
      expect(ring.length).toBeGreaterThanOrEqual(3)
      expect(ring.length).toBeLessThanOrEqual(30)
      // Convex: every turn the same way round.
      const turns = ring.map((p, i) =>
        cross(p, ring[(i + 1) % ring.length]!, ring[(i + 2) % ring.length]!),
      )
      expect(turns.every((t) => t > 0) || turns.every((t) => t < 0)).toBe(true)
      // Every pivot on the link sits inside, clear of the edge.
      const body = project.topology!.bodies.find((b) => b.id === outline.body)!
      for (const name of body.points) {
        const pivot = toMm(truth, project.points[name]!)
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i]!
          const b = ring[(i + 1) % ring.length]!
          const side = cross(a, b, pivot) / Math.hypot(b.x - a.x, b.y - a.y)
          expect(Math.abs(side)).toBeGreaterThan(10)
          expect(Math.sign(side)).toBe(Math.sign(turns[0]!))
        }
      }
    }
  })

  it('places the outlines in mm (y down) with no photo', () => {
    const project = traced(horst, false)
    for (const outline of guessed(project)) {
      const body = project.topology!.bodies.find((b) => b.id === outline.body)!
      const pivot = toMm(IDENTITY, project.points[body.points[0]!]!)
      const ring = outline.path.map((p) => toMm(IDENTITY, p))
      const nearest = Math.min(...ring.map((p) => Math.hypot(p.x - pivot.x, p.y - pivot.y)))
      expect(nearest).toBeGreaterThan(10)
      expect(nearest).toBeLessThan(60)
    }
  })

  it('gives the same outlines for the same trace', () => {
    expect(guessed(traced(horst))).toEqual(guessed(traced(horst)))
  })

  it.each(TEMPLATES.map((t) => [t.label, t] as const))(
    'guesses a %s trace that parses and exports without anchor warnings',
    (_, template) => {
      for (const photo of [true, false]) {
        const project = traced(template, photo)
        const next = traceReducer(project, { type: 'placeOutlines', outlines: guessed(project) })
        expect(next.outlines).toHaveLength(links(project).length)
        expect(parseTraceProject(next).ok).toBe(true)
        const result = exportBike(next)
        if (!result.ok) throw new Error(result.errors.join('\n'))
        expect(result.warnings.filter((w) => w.startsWith('Outline'))).toEqual([])
        expect(result.bike.configurations[0]!.suspension!.outlines).toHaveLength(
          links(project).length,
        )
      }
    },
  )

  describe("says why it can't guess", () => {
    it('without a topology', () => {
      expect(guessOutlines(blankProject(horst, true))).toEqual({
        ok: false,
        reason: expect.stringMatching(/topology/i),
      })
    })

    it('when the photo is not calibrated', () => {
      const project = traced(horst)
      const result = guessOutlines({
        ...project,
        calibration: { landmarks: {}, dimensions: {} },
      })
      expect(result).toEqual({ ok: false, reason: expect.stringMatching(/calibrat/i) })
    })

    it('when the points cannot be fitted', () => {
      const project = traced(horst)
      const result = guessOutlines({
        ...project,
        constraints: [{ a: 'mainPivot', b: 'nowhere', length: 10, tolerance: 1 }],
      })
      expect(result).toEqual({ ok: false, reason: expect.stringMatching(/fit/i) })
    })

    it('when every link has an outline', () => {
      const project = traced(horst)
      const result = guessOutlines({ ...project, outlines: guessed(project) })
      expect(result).toEqual({ ok: false, reason: expect.stringMatching(/already/i) })
    })
  })
})
