// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  calibrate,
  calibrateProject,
  fitPoints,
  fitProject,
  landmarkTargets,
  toMm,
  toPx,
  tyreDiameter,
  type Correspondence,
  type Similarity,
} from './fit'
import { parseTraceProject, type TraceProject } from './traceSchema'

const truth: Similarity = { scale: 0.8, rotation: 0.05, translation: { x: -650, y: 420 } }

/** Deterministic pseudo-noise in [−1, 1]. */
const noise = (i: number) => Math.sin(i * 12.9898) * 0.5 + Math.cos(i * 78.233) * 0.5

const landmarksMm: Record<string, { x: number; y: number }> = {
  rearAxle: { x: -440, y: 20 },
  frontAxle: { x: 820, y: 30 },
  bb: { x: 0, y: 0 },
  headTubeTop: { x: 470, y: 640 },
  headTubeBottom: { x: 520, y: 520 },
}

const correspondences = (jitterMm = 0): Correspondence[] =>
  Object.entries(landmarksMm).map(([name, mm], i) => ({
    name,
    mm,
    px: toPx(truth, { x: mm.x + jitterMm * noise(2 * i), y: mm.y + jitterMm * noise(2 * i + 1) }),
  }))

describe('calibrate', () => {
  it('recovers a known similarity exactly from exact landmarks', () => {
    const result = calibrate(correspondences())
    if (!result.ok) throw new Error(result.error)
    const { transform, rms } = result.fit
    expect(transform.scale).toBeCloseTo(truth.scale, 9)
    expect(transform.rotation).toBeCloseTo(truth.rotation, 9)
    expect(transform.translation.x).toBeCloseTo(truth.translation.x, 6)
    expect(transform.translation.y).toBeCloseTo(truth.translation.y, 6)
    expect(rms).toBeLessThan(1e-6)
  })

  it('recovers a known similarity from noisy landmarks and reports the residuals in mm', () => {
    const inputs = correspondences(3)
    const result = calibrate(inputs)
    if (!result.ok) throw new Error(result.error)
    const { transform, rms, landmarks } = result.fit
    expect(transform.scale).toBeCloseTo(truth.scale, 2)
    expect(transform.rotation).toBeCloseTo(truth.rotation, 2)

    expect(landmarks.map((l) => l.name)).toEqual(Object.keys(landmarksMm))
    landmarks.forEach((l, i) => {
      const at = toMm(transform, inputs[i]!.px)
      const want = inputs[i]!.mm
      expect(l.residual).toBeCloseTo(Math.hypot(at.x - want.x, at.y - want.y), 9)
      expect(l.residual).toBeLessThan(6)
    })
    const meanSquare = landmarks.reduce((s, l) => s + l.residual ** 2, 0) / landmarks.length
    expect(rms).toBeCloseTo(Math.sqrt(meanSquare), 9)
    expect(rms).toBeGreaterThan(0.1)
  })

  it('maps pixels (y down) to mm (y up) and back', () => {
    const px = { x: 123, y: 456 }
    const back = toPx(truth, toMm(truth, px))
    expect(back.x).toBeCloseTo(px.x, 9)
    expect(back.y).toBeCloseTo(px.y, 9)
    const level: Similarity = { scale: 1, rotation: 0, translation: { x: 0, y: 0 } }
    expect(toMm(level, { x: 0, y: 10 }).y).toBe(-10)
  })

  it('takes the scale from a dimension alone when its weight dominates', () => {
    // Two landmarks fix rotation and position; their mm targets are 2% too
    // far apart, but a heavily weighted eye-to-eye (no mm targets of its own)
    // pins the true scale.
    const a = { x: 0, y: 0 }
    const b = { x: 1000, y: 0 }
    const stretched: Correspondence[] = [
      { name: 'bb', px: toPx(truth, a), mm: a },
      { name: 'frontAxle', px: toPx(truth, b), mm: { x: 1020, y: 0 } },
    ]
    const eyes = { a: toPx(truth, { x: 200, y: 300 }), b: toPx(truth, { x: 450, y: 300 }) }
    const term = { name: 'eyeToEye', ...eyes, length: 250, weight: 1e6 }

    const plain = calibrate(stretched)
    const scaled = calibrate(stretched, [term])
    if (!plain.ok || !scaled.ok) throw new Error('calibration failed')
    expect(plain.fit.transform.scale).toBeCloseTo(truth.scale * 1.02, 6)
    expect(scaled.fit.transform.scale).toBeCloseTo(truth.scale, 4)
    expect(scaled.fit.distances).toEqual([{ name: 'eyeToEye', residual: expect.any(Number) }])
    expect(Math.abs(scaled.fit.distances[0]!.residual)).toBeLessThan(0.01)
    expect(scaled.fit.transform.rotation).toBeCloseTo(truth.rotation, 9)
  })

  it('rejects too few landmarks with a clear error', () => {
    const one = calibrate(correspondences().slice(0, 1), [
      { name: 'wheelbase', a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, length: 1250 },
    ])
    expect(one).toEqual({ ok: false, error: expect.stringMatching(/at least 2 landmarks/) })
    expect(calibrate([])).toMatchObject({ ok: false })
  })

  it('rejects landmarks clicked on the same pixel', () => {
    const px = { x: 10, y: 10 }
    const result = calibrate([
      { name: 'bb', px, mm: { x: 0, y: 0 } },
      { name: 'rearAxle', px, mm: { x: -440, y: 20 } },
    ])
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/same pixel/) })
  })
})

describe('fitPoints', () => {
  it('satisfies consistent constraints to within tolerance', () => {
    // A link 100 mm long and a triangle with known sides, clicked a few mm off.
    const result = fitPoints(
      {
        p: { at: { x: 0, y: 0 }, uncertainty: 5 },
        q: { at: { x: 106, y: 3 }, uncertainty: 5 },
        r: { at: { x: 48, y: 82 }, uncertainty: 5 },
      },
      [
        { a: 'p', b: 'q', length: 100, tolerance: 0.5 },
        { a: 'q', b: 'r', length: 100, tolerance: 0.5 },
        { a: 'r', b: 'p', length: 100, tolerance: 0.5 },
      ],
    )
    if (!result.ok) throw new Error(result.error)
    expect(result.fit.converged).toBe(true)
    for (const c of result.fit.constraints) {
      expect(Math.abs(c.residual)).toBeLessThan(c.tolerance)
      expect(c.distance).toBeCloseTo(c.length + c.residual, 9)
    }
  })

  it('keeps typed points exactly fixed', () => {
    const typed = { x: 12.5, y: -7.25 }
    const result = fitPoints(
      {
        typed: { at: typed, uncertainty: 5, fixed: true },
        measured: { at: { x: 0, y: 40 }, uncertainty: 0 },
        clicked: { at: { x: 90, y: 0 }, uncertainty: 8 },
      },
      [
        { a: 'typed', b: 'clicked', length: 120, tolerance: 0.2 },
        { a: 'measured', b: 'clicked', length: 120, tolerance: 0.2 },
      ],
    )
    if (!result.ok) throw new Error(result.error)
    const { points, constraints } = result.fit
    expect(points.typed).toEqual(typed)
    expect(points.measured).toEqual({ x: 0, y: 40 })
    expect(points.clicked).not.toEqual({ x: 90, y: 0 })
    for (const c of constraints) expect(Math.abs(c.residual)).toBeLessThan(c.tolerance)
  })

  it('reports residuals when constraints conflict', () => {
    // Two fixed points 100 mm apart can't also be 110 mm apart via a third
    // collinear point with lengths 40 and 40.
    const result = fitPoints(
      {
        a: { at: { x: 0, y: 0 }, uncertainty: 0 },
        b: { at: { x: 100, y: 0 }, uncertainty: 0 },
        m: { at: { x: 50, y: 0 }, uncertainty: 5 },
      },
      [
        { a: 'a', b: 'm', length: 40, tolerance: 1 },
        { a: 'm', b: 'b', length: 40, tolerance: 1 },
        { a: 'a', b: 'b', length: 110, tolerance: 1 },
      ],
    )
    if (!result.ok) throw new Error(result.error)
    const [am, mb, ab] = result.fit.constraints
    expect(am!.residual).toBeGreaterThan(5)
    expect(mb!.residual).toBeGreaterThan(5)
    expect(am!.residual).toBeCloseTo(mb!.residual, 3)
    expect(ab!.residual).toBeCloseTo(-10, 9)
  })

  it('rejects a constraint on an unknown point', () => {
    const result = fitPoints({ a: { at: { x: 0, y: 0 }, uncertainty: 5 } }, [
      { a: 'a', b: 'ghost', length: 10, tolerance: 1 },
    ])
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/"ghost"/) })
  })
})

const project = (): TraceProject => {
  const geometry = {
    frame: {
      stack: 640,
      reach: 480,
      headAngle: 63,
      seatAngle: 77,
      headTubeLength: 120,
      seatTubeLength: 450,
      chainstayLength: 450,
      bbDrop: 15,
    },
    fork: { axleToCrown: 590, offset: 52, travel: 200 },
    wheels: { front: { rim: '29', tyreWidth: 62 }, rear: { rim: '29', tyreWidth: 62 } },
    drivetrain: { chainring: 34, cogs: [11, 13, 15, 17, 19, 22, 25] },
  } as const
  const targets = landmarkTargets(geometry)!
  const landmarks = Object.fromEntries(
    Object.entries(targets).map(([name, mm]) => [name, toPx(truth, mm)]),
  )
  const parsed = parseTraceProject({
    traceVersion: 2,
    bike: {
      brand: 'Generic',
      model: 'Traced',
      year: null,
      size: 'L',
      category: 'downhill',
      source: { url: null, notes: null },
    },
    configuration: { id: 'standard', label: 'Standard' },
    photo: {
      url: null,
      filename: 'bike.png',
      width: 2000,
      height: 1200,
      sha256: 'a'.repeat(64),
    },
    calibration: { landmarks, dimensions: {} },
    points: {
      mainPivot: toPx(truth, { x: 40, y: 80 }),
      linkPivot: toPx(truth, { x: 120, y: 60 }),
    },
    typed: { shockFrameEye: { x: 150, y: 250 } },
    provenance: { mainPivot: { source: 'photo', uncertainty: 8 } },
    constraints: [{ a: 'mainPivot', b: 'linkPivot', length: 90, tolerance: 0.5 }],
    outlines: [],
    geometry,
  })
  if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
  return parsed.project
}

describe('project calibration and fit', () => {
  it('places the landmarks in the BB-origin mm frame', () => {
    const targets = landmarkTargets(project().geometry)!
    expect(targets.bb).toEqual({ x: 0, y: 0 })
    expect(targets.rearAxle!.y).toBe(15)
    expect(targets.frontAxle!.x - targets.rearAxle!.x).toBeGreaterThan(1250)
    expect(targets.headTubeTop!.y).toBeCloseTo(640, 6)
    expect(targets.headTubeTop!.x).toBeCloseTo(480, 6)
  })

  it('calibrates from clicked landmarks and fits clicked points against typed ones', () => {
    const p = project()
    const calibrated = calibrateProject(p)
    if (!calibrated.ok) throw new Error(calibrated.error)
    expect(calibrated.fit.transform.scale).toBeCloseTo(truth.scale, 6)
    expect(calibrated.fit.rms).toBeLessThan(1e-6)

    const fitted = fitProject(p, calibrated.fit.transform)
    if (!fitted.ok) throw new Error(fitted.error)
    expect(fitted.fit.points.shockFrameEye).toEqual({ x: 150, y: 250 })
    const [link] = fitted.fit.constraints
    expect(Math.abs(link!.residual)).toBeLessThan(0.5)
    // The less certain main pivot moves further than the default-uncertainty link pivot.
    const moved = (name: string, from: { x: number; y: number }) =>
      Math.hypot(fitted.fit.points[name]!.x - from.x, fitted.fit.points[name]!.y - from.y)
    expect(moved('mainPivot', { x: 40, y: 80 })).toBeGreaterThan(
      moved('linkPivot', { x: 120, y: 60 }),
    )
  })

  it('places the landmarks from the photographed bike when the photo shows another size', () => {
    const p = project()
    const photographed = {
      frame: { ...p.geometry.frame, reach: 455, stack: 632, chainstayLength: 445, bbDrop: 0 },
      fork: p.geometry.fork,
      wheels: { ...p.geometry.wheels, rear: { rim: '27.5', tyreWidth: 62 } },
    } as const
    const landmarks = Object.fromEntries(
      Object.entries(landmarkTargets(photographed)!).map(([name, mm]) => [name, toPx(truth, mm)]),
    )
    const calibrated = calibrateProject({
      ...p,
      calibration: { landmarks, dimensions: {}, geometry: photographed },
    })
    if (!calibrated.ok) throw new Error(calibrated.error)
    expect(calibrated.fit.transform.scale).toBeCloseTo(truth.scale, 6)
    expect(calibrated.fit.rms).toBeLessThan(1e-6)
  })
})

describe('calibration dimensions', () => {
  const distances = (p: TraceProject) => {
    const calibrated = calibrateProject(p)
    if (!calibrated.ok) throw new Error(calibrated.error)
    return Object.fromEntries(calibrated.fit.distances.map((d) => [d.name, d.residual]))
  }
  const withPublished = (p: TraceProject, wheelbase: number): TraceProject => ({
    ...p,
    geometry: { ...p.geometry, published: { wheelbase } },
  })
  /** Tyre top and bottom 750 mm apart, straight above the axle, in the photo's pixels. */
  const tyre = (p: TraceProject, end: 'front' | 'rear') => {
    const axle = landmarkTargets(p.geometry)![`${end}Axle`]!
    return {
      [`${end}TyreTop`]: toPx(truth, { x: axle.x, y: axle.y + 375 }),
      [`${end}TyreBottom`]: toPx(truth, { x: axle.x, y: axle.y - 375 }),
    }
  }
  const withLandmarks = (p: TraceProject, extra: object): TraceProject => ({
    ...p,
    calibration: { ...p.calibration, landmarks: { ...p.calibration.landmarks, ...extra } },
  })

  it('measures the axles against the published wheelbase', () => {
    const p = project()
    const targets = landmarkTargets(p.geometry)!
    const traced = Math.hypot(
      targets.frontAxle!.x - targets.rearAxle!.x,
      targets.frontAxle!.y - targets.rearAxle!.y,
    )
    expect(distances(withPublished(p, traced)).wheelbase).toBeCloseTo(0, 6)
    // A shorter published wheelbase pulls the scale down, but not all the way.
    const short = withPublished(p, traced - 10)
    const residual = distances(short).wheelbase!
    expect(residual).toBeGreaterThan(0)
    expect(residual).toBeLessThan(10)
    const calibrated = calibrateProject(short)
    expect(calibrated.ok && calibrated.fit.transform.scale).toBeLessThan(truth.scale)
  })

  it('has no wheelbase term without a published wheelbase', () => {
    expect(distances(project())).toEqual({})
  })

  it('has no wheelbase term without both axles', () => {
    const p = withPublished(project(), 1200)
    const landmarks = { ...p.calibration.landmarks }
    delete landmarks.frontAxle
    expect(distances({ ...p, calibration: { ...p.calibration, landmarks } })).toEqual({})
  })

  it('leaves the wheelbase out when the photo shows another bike', () => {
    const p = withPublished(project(), 1200)
    expect(distances({ ...p, calibration: { ...p.calibration, geometry: p.geometry } })).toEqual({})
  })

  it('measures each tyre against its own diameter', () => {
    const p = withLandmarks(project(), { ...tyre(project(), 'front'), ...tyre(project(), 'rear') })
    const both = distances({
      ...p,
      calibration: {
        ...p.calibration,
        dimensions: { frontTyreDiameter: 740, rearTyreDiameter: 760 },
      },
    })
    expect(both.frontTyreDiameter).toBeCloseTo(10, 6)
    expect(both.rearTyreDiameter).toBeCloseTo(-10, 6)
  })

  it('measures a tyre against its estimate while no diameter is stored', () => {
    // 29" rim, 62 mm tyre: 622 + 2 × 62 = 746.
    const p = withLandmarks(project(), tyre(project(), 'rear'))
    const measured = (dimensions: TraceProject['calibration']['dimensions']) =>
      calibrateProject({ ...p, calibration: { ...p.calibration, dimensions } })
    expect(measured({})).toEqual(measured({ rearTyreDiameter: 746 }))
    expect(measured({})).not.toEqual(measured({ rearTyreDiameter: 750 }))
    expect(Object.keys(distances(p))).toEqual(['rearTyreDiameter'])
  })

  it('estimates a tyre from its rim and width, unless a diameter is stored', () => {
    const p = project()
    const geometry = {
      ...p.geometry,
      wheels: { front: { rim: '27.5', tyreWidth: 60 }, rear: { rim: '26', tyreWidth: 58 } },
    } as const
    const q = { ...p, geometry }
    expect(tyreDiameter(q, 'front')).toEqual({ length: 704, estimated: true })
    expect(tyreDiameter(q, 'rear')).toEqual({ length: 675, estimated: true })
    const stored = {
      ...q,
      calibration: { ...q.calibration, dimensions: { rearTyreDiameter: 690 } },
    }
    expect(tyreDiameter(stored, 'rear')).toEqual({ length: 690, estimated: false })
  })
})
