// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Point } from '../geometry/solve'
import { FRAME_BODY } from '../library/bikeSchema'
import { applyTemplate, exportBike, IDENTITY, nominalLandmarks, projectTransform } from './convert'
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

/** A project started on `template`, with each of its points placed where the template has it. */
function traced(template: TopologyTemplate, photo = true): TraceProject {
  const project = applyTemplate(blankProject(template, photo), template)
  const mapped = projectTransform(project)
  if (!mapped.ok) throw new Error(mapped.error)
  const placed = Object.entries(template.points).filter(
    ([name]) => !Object.hasOwn(project.points, name) && !Object.hasOwn(project.typed, name),
  )
  return {
    ...project,
    points: {
      ...project.points,
      ...Object.fromEntries(placed.map(([name, mm]) => [name, toPx(mapped.transform, mm)])),
    },
  }
}

function guessed(project: TraceProject) {
  const result = guessOutlines(project)
  if (!result.ok) throw new Error(result.reason)
  return result.outlines
}

const bodies = (project: TraceProject) => project.topology!.bodies.map((b) => b.id)
const isLink = (outline: { body: string }) => outline.body !== FRAME_BODY
const frameOutline = (project: TraceProject) => guessed(project).find((o) => !isLink(o))!

/** Twice the signed area of a ring; its sign is the winding. */
function cross(o: Point, a: Point, b: Point) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

describe('guessOutlines', () => {
  it('gives one outline to each body without one', () => {
    const project = traced(horst)
    const outlines = guessed(project)
    expect(outlines.map((o) => o.body)).toEqual(bodies(project))
  })

  it('leaves bodies that already have an outline alone', () => {
    const project = traced(horst)
    const [first, ...rest] = guessed(project)
    const outlines = guessed({ ...project, outlines: [first!] })
    expect(outlines).toEqual(rest)
  })

  it('pads each link by a margin, as one convex ring of 3 to 30 vertices', () => {
    const project = traced(horst)
    for (const outline of guessed(project).filter(isLink)) {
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
    for (const outline of guessed(project).filter(isLink)) {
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
        expect(next.outlines).toHaveLength(bodies(project).length)
        expect(parseTraceProject(next).ok).toBe(true)
        const result = exportBike(next)
        if (!result.ok) throw new Error(result.errors.join('\n'))
        expect(result.warnings.filter((w) => w.startsWith('Outline'))).toEqual([])
        expect(result.bike.configurations[0]!.suspension!.outlines).toHaveLength(
          bodies(project).length,
        )
      }
    },
  )

  describe('the front frame', () => {
    /** Even-odd ray cast. */
    function inside(p: Point, ring: readonly Point[]) {
      let odd = false
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i]!
        const b = ring[j]!
        if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y)) {
          odd = !odd
        }
      }
      return odd
    }

    function selfIntersects(ring: readonly Point[]) {
      const n = ring.length
      for (let i = 0; i < n; i++) {
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue
          const [a, b, c, d] = [ring[i]!, ring[(i + 1) % n]!, ring[j]!, ring[(j + 1) % n]!]
          if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) {
            return true
          }
        }
      }
      return false
    }

    /** The frame outline in mm: its outer ring and its holes. */
    function frameRings(project: TraceProject, transform = truth) {
      const { path, holes = [] } = frameOutline(project)
      const mm = (ring: readonly Point[]) => ring.map((p) => toMm(transform, p))
      return { outer: mm(path), holes: holes.map(mm) }
    }

    it.each(TEMPLATES.map((t) => [t.label, t] as const))(
      'is one ring round the tubes and pivots of a %s, with the main triangle as its one hole',
      (_, template) => {
        const project = traced(template)
        const { outer, holes } = frameRings(project)
        expect(holes).toHaveLength(1)
        const [hole] = holes as [Point[]]
        expect(outer.length).toBeGreaterThanOrEqual(12)
        expect(outer.length).toBeLessThanOrEqual(30)
        expect(hole.length).toBeGreaterThanOrEqual(3)
        expect(hole.length).toBeLessThanOrEqual(30)
        expect(selfIntersects(outer)).toBe(false)
        expect(selfIntersects(hole)).toBe(false)
        expect(hole.every((p) => inside(p, outer))).toBe(true)

        const marks = Object.values(nominalLandmarks(project.geometry)!)
        const middle = {
          x: marks.reduce((s, p) => s + p.x, 0) / marks.length,
          y: marks.reduce((s, p) => s + p.y, 0) / marks.length,
        }
        expect(inside(middle, hole)).toBe(true)
        const frame = project.topology!.bodies.find((b) => b.id === FRAME_BODY)!
        const pivots = frame.points.map((name) => toMm(truth, project.points[name]!))
        for (const p of [...marks, ...pivots]) {
          expect(inside(p, outer)).toBe(true)
          expect(inside(p, hole)).toBe(false)
        }
      },
    )

    it("anchors its tube edges to the tube's landmarks", () => {
      const tubes = [
        ['headTubeTop', 'headTubeBottom'],
        ['headTubeTop', 'seatTubeTop'],
        ['headTubeBottom', 'bb'],
        ['bb', 'seatTubeTop'],
      ].map((pair) => pair.join())
      const { path, holes = [] } = frameOutline(traced(horst))
      const vertices = [...path, ...holes.flat()]
      const anchored = vertices.filter((v) => v.anchors)
      expect(anchored.length).toBeGreaterThan(vertices.length / 2)
      for (const { anchors } of anchored) expect(tubes).toContain(anchors!.join())
    })

    it('sits where the photographed bike is, when that is not the one traced', () => {
      const photographed = traced(horst)
      const geometry = photographed.geometry
      const bigger = {
        ...geometry,
        frame: {
          ...geometry.frame,
          reach: geometry.frame.reach + 60,
          stack: geometry.frame.stack + 40,
        },
      }
      const project: TraceProject = {
        ...photographed,
        geometry: bigger,
        calibration: {
          ...photographed.calibration,
          geometry: { frame: geometry.frame, fork: geometry.fork, wheels: geometry.wheels },
        },
      }
      expect(frameOutline(project)).toEqual(frameOutline(photographed))

      const result = exportBike(
        traceReducer(project, { type: 'placeOutlines', outlines: guessed(project) }),
      )
      if (!result.ok) throw new Error(result.errors.join('\n'))
      expect(result.warnings.filter((w) => w.startsWith('Outline'))).toEqual([])
    })

    it('is placed in mm (y down) with no photo', () => {
      const project = traced(horst, false)
      const { outer, holes } = frameRings(project, IDENTITY)
      for (const p of Object.values(nominalLandmarks(project.geometry)!)) {
        expect(inside(p, outer)).toBe(true)
        expect(inside(p, holes[0]!)).toBe(false)
      }
    })
  })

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

    it('when every body has an outline', () => {
      const project = traced(horst)
      const result = guessOutlines({ ...project, outlines: guessed(project) })
      expect(result).toEqual({ ok: false, reason: expect.stringMatching(/already/i) })
    })
  })
})
