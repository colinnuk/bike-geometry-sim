// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { IDENTITY } from './convert'
import { toPx, type Similarity } from './fit'
import { ghostPoints, unplacedPoints } from './ghosts'
import { TEMPLATES } from './templates'
import type { TraceProject } from './traceSchema'

const horst = TEMPLATES.find((t) => t.id === 'horst-4-bar')!
const truth: Similarity = { scale: 0.6, rotation: -0.03, translation: { x: -700, y: 520 } }

/** A Horst 4-bar picked on a photo, nothing placed, on a 440 mm chainstay with 42 mm drop. */
function picked(): TraceProject {
  return {
    traceVersion: 2,
    bike: {
      brand: 'Generic',
      model: 'Ghost',
      year: 2026,
      size: 'M',
      category: 'trail',
      source: { url: null, notes: null },
    },
    configuration: { id: 'standard', label: 'Standard' },
    photo: { url: null, filename: 'bike.jpg', width: 2400, height: 1600, sha256: 'ab'.repeat(32) },
    calibration: { landmarks: {}, dimensions: {} },
    points: {},
    typed: {},
    provenance: {},
    constraints: [],
    templateId: horst.id,
    topology: horst.topology,
    outlines: [],
    geometry: {
      frame: {
        stack: 625,
        reach: 470,
        headAngle: 64.5,
        seatAngle: 77,
        headTubeLength: 110,
        seatTubeLength: 430,
        chainstayLength: 440,
        bbDrop: 42,
      },
      fork: { axleToCrown: 580, offset: 44, travel: 160 },
      wheels: { front: { rim: '29', tyreWidth: 61 }, rear: { rim: '29', tyreWidth: 61 } },
      drivetrain: horst.drivetrain,
    },
  }
}

describe('unplacedPoints', () => {
  it('lists the template points still in the linkage that are neither clicked nor typed, in template order', () => {
    const project = picked()
    expect(unplacedPoints(project)).toEqual([
      'mainPivot',
      'horstPivot',
      'rearAxle',
      'seatstayPivot',
      'rockerPivot',
      'shockFrameEye',
      'shockRockerEye',
    ])
    project.points = { rearAxle: { x: 1, y: 2 } }
    project.typed = { mainPivot: { x: 0, y: 60 } }
    project.topology = {
      ...horst.topology,
      bodies: horst.topology.bodies.map((b) => ({
        ...b,
        points: b.points.filter((p) => p !== 'horstPivot'),
      })),
    }
    expect(unplacedPoints(project)).toEqual([
      'seatstayPivot',
      'rockerPivot',
      'shockFrameEye',
      'shockRockerEye',
    ])
  })

  it('has none without a template', () => {
    const project = picked()
    delete project.templateId
    expect(unplacedPoints(project)).toEqual([])
  })
})

describe('ghostPoints', () => {
  it('aligns the template on the calibrated rear-axle landmark and maps it to pixels', () => {
    const project = picked()
    project.calibration.landmarks = { rearAxle: toPx(truth, { x: -430, y: 35 }) }
    const ghosts = ghostPoints(project, truth)

    // The template's axle (−433.964, 30) moves to (−430, 35): every point by (3.964, 5).
    const mainPivot = ghosts['mainPivot']!
    expect(mainPivot.mm.x).toBeCloseTo(-51.036, 6)
    expect(mainPivot.mm.y).toBeCloseTo(70, 6)
    const px = toPx(truth, { x: -51.036, y: 70 })
    expect(mainPivot.px.x).toBeCloseTo(px.x, 6)
    expect(mainPivot.px.y).toBeCloseTo(px.y, 6)
    expect(ghosts['rearAxle']!.mm.x).toBeCloseTo(-430, 6)
    expect(ghosts['rearAxle']!.mm.y).toBeCloseTo(35, 6)
  })

  it("falls back to the geometry's rear axle without the landmark", () => {
    // A 440 mm chainstay with 42 mm drop puts the axle at (−√(440² − 42²), 42).
    const ghosts = ghostPoints(picked(), truth)
    expect(ghosts['rearAxle']!.mm.x).toBeCloseTo(-437.9909, 3)
    expect(ghosts['rearAxle']!.mm.y).toBeCloseTo(42, 6)
    expect(ghosts['horstPivot']!.mm.y).toBeCloseTo(24, 6)
  })

  it('draws as mm with y down on a trace without a photo', () => {
    const project = { ...picked(), photo: null }
    const ghost = ghostPoints(project, IDENTITY)['rearAxle']!
    expect(ghost.px.x).toBeCloseTo(-437.9909, 3)
    expect(ghost.px.y).toBeCloseTo(-42, 6)
  })

  it('has none until the photo is calibrated', () => {
    expect(ghostPoints(picked(), null)).toEqual({})
  })

  it('has none for clicked or typed points', () => {
    const project = picked()
    project.points = { rearAxle: { x: 1, y: 2 } }
    project.typed = { mainPivot: { x: 0, y: 60 } }
    const names = Object.keys(ghostPoints(project, truth))
    expect(names).not.toContain('rearAxle')
    expect(names).not.toContain('mainPivot')
    expect(names).toContain('horstPivot')
  })
})
