// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { backStep, currentStep, guideSteps, shownStep, skipStep, type GuideNav } from './guide'
import { TEMPLATES } from './templates'
import type { TraceProject } from './traceSchema'

const horst = TEMPLATES.find((t) => t.id === 'horst-4-bar')!

/** A fresh trace: no photo, nothing placed, no template. */
function fresh(): TraceProject {
  return {
    traceVersion: 2,
    bike: {
      brand: 'Generic',
      model: 'Guide',
      year: 2026,
      size: 'M',
      category: 'trail',
      source: { url: null, notes: null },
    },
    configuration: { id: 'standard', label: 'Standard' },
    photo: null,
    calibration: { landmarks: {}, dimensions: {} },
    points: {},
    typed: {},
    provenance: {},
    constraints: [],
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

function withHorst(project: TraceProject): TraceProject {
  return { ...project, templateId: horst.id, topology: horst.topology }
}

const ids = (project: TraceProject, skipped: readonly string[] = []) =>
  guideSteps(project, skipped).map((s) => s.id)

describe('guideSteps', () => {
  it('runs photo, the calibration landmarks, the optional tyres, then the template', () => {
    const steps = guideSteps(fresh(), [])
    expect(steps.map((s) => s.id)).toEqual([
      'photo',
      'landmark:rearAxle',
      'landmark:frontAxle',
      'landmark:bb',
      'landmark:headTubeTop',
      'landmark:headTubeBottom',
      'landmark:frontTyreTop',
      'landmark:frontTyreBottom',
      'landmark:rearTyreTop',
      'landmark:rearTyreBottom',
      'template',
    ])
    expect(steps.filter((s) => s.optional).map((s) => s.id)).toEqual([
      'landmark:frontTyreTop',
      'landmark:frontTyreBottom',
      'landmark:rearTyreTop',
      'landmark:rearTyreBottom',
    ])
    expect(steps.every((s) => !s.done && !s.skipped)).toBe(true)
  })

  it("ends on the picked template's points, in the template's order", () => {
    expect(ids(withHorst(fresh())).slice(-8)).toEqual([
      'template',
      'point:mainPivot',
      'point:horstPivot',
      'point:rearAxle',
      'point:seatstayPivot',
      'point:rockerPivot',
      'point:shockFrameEye',
      'point:shockRockerEye',
    ])
  })

  it('counts a step done once its photo, landmark, template or point is there, clicked or typed', () => {
    const project = withHorst({
      ...fresh(),
      photo: {
        url: null,
        filename: 'bike.jpg',
        width: 2400,
        height: 1600,
        sha256: 'ab'.repeat(32),
      },
      calibration: {
        landmarks: { rearAxle: { x: 1, y: 2 }, rearTyreTop: { x: 3, y: 4 } },
        dimensions: {},
      },
      points: { horstPivot: { x: 5, y: 6 } },
      typed: { mainPivot: { x: -55, y: 65 } },
    })
    const done = guideSteps(project, [])
      .filter((s) => s.done)
      .map((s) => s.id)
    expect(done).toEqual([
      'photo',
      'landmark:rearAxle',
      'landmark:rearTyreTop',
      'template',
      'point:mainPivot',
      'point:horstPivot',
    ])
  })

  it('describes each point step from the template', () => {
    const step = guideSteps(withHorst(fresh()), []).find((s) => s.id === 'point:horstPivot')
    expect(step).toMatchObject({
      kind: 'point',
      point: 'horstPivot',
      description: 'chainstay to seatstay, on the chainstay just ahead of and below the axle',
    })
  })

  it('drops the steps of template points taken out of the linkage', () => {
    const project = withHorst(fresh())
    project.topology = {
      ...horst.topology,
      bodies: horst.topology.bodies.map((b) => ({
        ...b,
        points: b.points.filter((p) => p !== 'horstPivot'),
      })),
    }
    expect(ids(project)).not.toContain('point:horstPivot')
  })

  it('marks the skipped steps', () => {
    const skipped = guideSteps(fresh(), ['photo', 'landmark:bb'])
      .filter((s) => s.skipped)
      .map((s) => s.id)
    expect(skipped).toEqual(['photo', 'landmark:bb'])
  })
})

describe('currentStep', () => {
  it('is the first step neither done nor skipped', () => {
    const project = {
      ...fresh(),
      photo: {
        url: null,
        filename: 'bike.jpg',
        width: 2400,
        height: 1600,
        sha256: 'ab'.repeat(32),
      },
      calibration: { landmarks: { frontAxle: { x: 1, y: 2 } }, dimensions: {} },
    }
    expect(currentStep(guideSteps(project, []))?.id).toBe('landmark:rearAxle')
    expect(currentStep(guideSteps(project, ['landmark:rearAxle']))?.id).toBe('landmark:bb')
  })

  it('stops on the optional tyre steps until they are skipped', () => {
    const project = {
      ...fresh(),
      photo: {
        url: null,
        filename: 'bike.jpg',
        width: 2400,
        height: 1600,
        sha256: 'ab'.repeat(32),
      },
      calibration: {
        landmarks: {
          rearAxle: { x: 1, y: 2 },
          frontAxle: { x: 1, y: 2 },
          bb: { x: 1, y: 2 },
          headTubeTop: { x: 1, y: 2 },
          headTubeBottom: { x: 1, y: 2 },
        },
        dimensions: {},
      },
    }
    expect(currentStep(guideSteps(project, []))?.id).toBe('landmark:frontTyreTop')
    const tyres = ['frontTyreTop', 'frontTyreBottom', 'rearTyreTop', 'rearTyreBottom']
    expect(
      currentStep(
        guideSteps(
          project,
          tyres.map((t) => `landmark:${t}`),
        ),
      )?.id,
    ).toBe('template')
  })

  it('is null once every step is done or skipped', () => {
    const all = ids(fresh())
    expect(currentStep(guideSteps(fresh(), all))).toBeNull()
  })
})

describe('walking the steps', () => {
  const START: GuideNav = { skipped: [], visiting: null }
  /** A photo and the rear axle in; the front axle is next. */
  const started = (): TraceProject => ({
    ...fresh(),
    photo: { url: null, filename: 'bike.jpg', width: 2400, height: 1600, sha256: 'ab'.repeat(32) },
    calibration: { landmarks: { rearAxle: { x: 1, y: 2 } }, dimensions: {} },
  })
  const shown = (project: TraceProject, nav: GuideNav) => shownStep(project, nav)?.id

  it('shows the current step', () => {
    expect(shown(started(), START)).toBe('landmark:frontAxle')
  })

  it('skips past the shown step', () => {
    const nav = skipStep(started(), START)
    expect(nav.skipped).toEqual(['landmark:frontAxle'])
    expect(shown(started(), nav)).toBe('landmark:bb')
  })

  it('goes back to a skipped step, no longer skipping it', () => {
    const nav = backStep(started(), skipStep(started(), START))
    expect(nav).toEqual(START)
    expect(shown(started(), nav)).toBe('landmark:frontAxle')
  })

  it('goes back to a done step, then on again', () => {
    const back = backStep(started(), START)
    expect(shown(started(), back)).toBe('landmark:rearAxle')
    const twice = backStep(started(), back)
    expect(shown(started(), twice)).toBe('photo')
    const on = skipStep(started(), twice)
    expect(shown(started(), on)).toBe('landmark:rearAxle')
    expect(on.skipped).toEqual([])
    // Back on the current step, it's shown as current again.
    expect(skipStep(started(), on)).toEqual(START)
  })

  it('stays on the first step going back', () => {
    expect(backStep(fresh(), START)).toEqual(START)
  })

  it('goes back to the last step once every step is done or skipped', () => {
    const all = guideSteps(fresh(), []).map((s) => s.id)
    const done: GuideNav = { skipped: all, visiting: null }
    expect(shown(fresh(), done)).toBeUndefined()
    expect(shown(fresh(), backStep(fresh(), done))).toBe('template')
  })

  it('shows the current step once a visited step is gone', () => {
    const nav: GuideNav = { skipped: [], visiting: 'point:mainPivot' }
    expect(shown(started(), nav)).toBe('landmark:frontAxle')
  })
})
