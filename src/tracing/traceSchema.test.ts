// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { emitTraceJsonSchema, TRACE_JSON_SCHEMA_PATH } from '../library/jsonSchema'
import { parseTraceProject } from './traceSchema'

const traceFile = () => ({
  $schema: '/schema/trace.schema.json',
  traceVersion: 2,
  bike: {
    brand: 'Generic',
    model: 'Traced',
    year: 2025,
    size: 'L',
    category: 'downhill',
    source: { url: 'https://example.com/geo', notes: null },
  },
  configuration: { id: 'standard', label: 'Standard' },
  photo: {
    url: 'https://example.com/bike.jpg',
    filename: 'bike.jpg',
    width: 2400,
    height: 1600,
    sha256: '0123456789abcdef'.repeat(4),
  },
  calibration: {
    landmarks: { bb: { x: 1200, y: 1000 }, rearAxle: { x: 650, y: 980 } },
    dimensions: { chainstay: 450, eyeToEye: 250 },
  },
  points: {
    main: { x: 1150, y: 900 },
    axle: { x: 650, y: 980 },
    rockerPivot: { x: 1140, y: 600 },
    seatstayTop: { x: 1060, y: 590 },
    shockFrame: { x: 1350, y: 800 },
    shockRocker: { x: 1140, y: 560 },
  },
  typed: { horst: { x: -390, y: 15 } },
  provenance: {
    main: { source: 'photo', uncertainty: 8 },
    horst: { source: 'measured', uncertainty: 1, note: 'Tape measure' },
  },
  constraints: [{ a: 'main', b: 'horst', length: 335, tolerance: 1 }],
  topology: {
    bodies: [
      { id: 'frame', points: ['main', 'rockerPivot', 'shockFrame'] },
      { id: 'chainstay', points: ['main', 'horst'] },
      { id: 'seatstay', points: ['horst', 'axle', 'seatstayTop'] },
      { id: 'rocker', points: ['rockerPivot', 'seatstayTop', 'shockRocker'] },
    ],
    shock: { bodyEye: 'shockFrame', shaftEye: 'shockRocker', eyeToEye: 250, stroke: 72.5 },
    rearAxle: 'axle',
    caliperBody: 'seatstay',
  },
  outlines: [
    {
      body: 'rocker',
      path: [
        { x: 1130, y: 590 },
        { x: 1150, y: 550 },
        { x: 1050, y: 580 },
      ],
    },
  ],
  geometry: {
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
    drivetrain: { chainring: 34, cogs: [11, 13, 15] },
  },
})

type Mutable = ReturnType<typeof traceFile> & Record<string, unknown>

function expectInvalid(mutate: (f: Mutable) => void, fragment: string) {
  const file = traceFile() as Mutable
  mutate(file)
  const result = parseTraceProject(file)
  expect(result.ok).toBe(false)
  if (!result.ok) expect(result.errors.join('\n')).toContain(fragment)
}

describe('parseTraceProject', () => {
  it('accepts a full project', () => {
    const result = parseTraceProject(traceFile())
    expect(result.ok ? null : result.errors).toBeNull()
  })

  it('accepts a project with no photo and no topology yet', () => {
    const file = traceFile() as Mutable
    ;(file as Record<string, unknown>).photo = null
    delete (file as Record<string, unknown>).topology
    file.outlines = []
    const result = parseTraceProject(file)
    expect(result.ok ? null : result.errors).toBeNull()
  })

  it('rejects a bad photo hash and an unknown calibration landmark', () => {
    expectInvalid((f) => {
      f.photo.sha256 = 'XYZ'
    }, 'photo.sha256')
    expectInvalid((f) => {
      ;(f.calibration.landmarks as Record<string, unknown>).seatClamp = { x: 0, y: 0 }
    }, 'calibration.landmarks')
  })

  it('rejects constraints and provenance on points that are neither clicked nor typed', () => {
    expectInvalid((f) => {
      f.constraints.push({ a: 'main', b: 'ghost', length: 10, tolerance: 1 })
    }, 'constraints.1.b: Point "ghost" is neither clicked nor typed')
    expectInvalid((f) => {
      ;(f.provenance as Record<string, unknown>).ghost = { source: 'photo', uncertainty: 5 }
    }, 'provenance.ghost')
  })

  it('rejects a constraint between a point and itself, or with no tolerance', () => {
    expectInvalid((f) => {
      f.constraints[0]!.b = 'main'
    }, 'constraints.0: A constraint needs two different points')
    expectInvalid((f) => {
      f.constraints[0]!.tolerance = 0
    }, 'constraints.0.tolerance')
  })

  it('rejects outlines on unknown bodies', () => {
    expectInvalid((f) => {
      f.outlines[0]!.body = 'swingarm'
    }, 'outlines.0.body: Unknown body "swingarm"')
  })

  it('accepts a linkage still being traced, which the bike file export would refuse', () => {
    const file = traceFile() as Mutable
    // A point still to place, a body down to one point, and a fork spring its travel outgrows.
    file.topology.bodies[1]!.points.push('ghost')
    file.topology.bodies[3]!.points = ['rockerPivot']
    file.geometry.fork = {
      ...file.geometry.fork,
      spring: {
        type: 'air',
        pistonDiameter: 32,
        positiveLength: 150,
        negativeLength: 60,
        spacerVolume: 10,
        spacers: 0,
        maxSpacers: 6,
      },
    } as typeof file.geometry.fork
    const result = parseTraceProject(file)
    expect(result.ok ? null : result.errors).toBeNull()
  })

  it('rejects an outline with fewer than 3 vertices', () => {
    expectInvalid((f) => {
      f.outlines[0]!.path.pop()
    }, 'outlines.0.path')
  })

  it('never throws, even on garbage input', () => {
    for (const garbage of [null, 42, 'x', [], {}]) {
      expect(parseTraceProject(garbage).ok).toBe(false)
    }
  })
})

describe('upgrading a version 1 project', () => {
  /** As written before version 2: a calibration wheelbase and one tyre pair. */
  const v1 = (published?: object) => {
    const file = traceFile()
    return {
      ...file,
      traceVersion: 1,
      calibration: {
        landmarks: {
          ...file.calibration.landmarks,
          tyreTop: { x: 1800, y: 600 },
          tyreBottom: { x: 1800, y: 1350 },
        },
        dimensions: { chainstay: 450, wheelbase: 1260, wheelDiameter: 744 },
      },
      geometry: { ...file.geometry, ...(published && { published }) },
    }
  }
  const upgraded = (input: unknown) => {
    const result = parseTraceProject(input)
    if (!result.ok) throw new Error(result.errors.join('\n'))
    return result.project
  }

  it('moves the calibration wheelbase to an empty published wheelbase', () => {
    const project = upgraded(v1({ bbHeight: 350 }))
    expect(project.traceVersion).toBe(2)
    expect(project.geometry.published).toEqual({ bbHeight: 350, wheelbase: 1260 })
    expect(project.calibration.dimensions).not.toHaveProperty('wheelbase')
  })

  it('adds a published block for the wheelbase when there is none', () => {
    expect(upgraded(v1()).geometry.published).toEqual({ wheelbase: 1260 })
  })

  it('drops the calibration wheelbase when one is already published', () => {
    const project = upgraded(v1({ wheelbase: 1255 }))
    expect(project.geometry.published).toEqual({ wheelbase: 1255 })
    expect(project.calibration.dimensions).not.toHaveProperty('wheelbase')
  })

  it("makes the tyre landmarks and wheel diameter the front tyre's", () => {
    const { landmarks, dimensions } = upgraded(v1()).calibration
    expect(landmarks).toEqual({
      bb: { x: 1200, y: 1000 },
      rearAxle: { x: 650, y: 980 },
      frontTyreTop: { x: 1800, y: 600 },
      frontTyreBottom: { x: 1800, y: 1350 },
    })
    expect(dimensions).toEqual({ chainstay: 450, frontTyreDiameter: 744 })
  })

  it('leaves a version 2 project unchanged', () => {
    const current = { ...traceFile(), traceVersion: 2, templateId: 'horst' }
    expect(upgraded(current)).toEqual(current)
  })

  it('rejects the version 1 names in a version 2 project', () => {
    const current = upgraded(v1())
    const stale = {
      ...current,
      calibration: { ...current.calibration, dimensions: { wheelDiameter: 744 } },
    }
    expect(parseTraceProject(stale).ok).toBe(false)
  })
})

describe('tracing project JSON Schema', () => {
  it('matches the committed file (run `pnpm schema:emit` if this fails)', () => {
    expect(readFileSync(resolve(TRACE_JSON_SCHEMA_PATH), 'utf8')).toBe(emitTraceJsonSchema())
  })
})
