// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { solve } from '../geometry/solve'
import { parseBikeFile } from './bikeSchema'
import { emitBikeJsonSchema, JSON_SCHEMA_PATH } from './jsonSchema'

const trailFile = () => ({
  $schema: '/schema/bike.schema.json',
  schemaVersion: 1,
  brand: 'Generic',
  model: 'Trail',
  year: null,
  size: 'M',
  category: 'trail',
  source: { url: null, notes: null },
  defaultConfiguration: 'standard',
  configurations: [
    {
      id: 'standard',
      label: 'Standard',
      frame: {
        stack: 625,
        reach: 470,
        headAngle: 64.5,
        seatAngle: 77,
        headTubeLength: 110,
        seatTubeLength: 430,
        chainstayLength: 435,
        bbDrop: 30,
      },
      fork: { axleToCrown: 571, offset: 44, lowerHeadsetStack: 0 },
      wheels: { front: { rim: '29', tyreWidth: 61 }, rear: { rim: '29', tyreWidth: 61 } },
      published: {
        wheelbase: 1230,
        trail: 125,
        bbHeight: 340,
        effectiveTopTube: 610,
        frontCentre: 795,
      },
    },
  ],
})

type Mutable = ReturnType<typeof trailFile> & Record<string, unknown>

function expectInvalid(mutate: (file: Mutable) => void, pathFragment: string) {
  const file = trailFile() as Mutable
  mutate(file)
  const result = parseBikeFile(file)
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.errors.length).toBeGreaterThan(0)
  expect(result.errors.join('\n')).toContain(pathFragment)
}

describe('parseBikeFile', () => {
  it('accepts the spec example trail file', () => {
    const result = parseBikeFile(trailFile())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.bike.brand).toBe('Generic')
    expect(result.bike.configurations[0]?.wheels.front.rim).toBe('29')
  })

  it('accepts a file without $schema, published or lowerHeadsetStack', () => {
    const file = trailFile() as Mutable
    delete (file as Partial<Mutable>).$schema
    const config = file.configurations[0]!
    delete (config as Partial<typeof config>).published
    delete (config.fork as Partial<typeof config.fork>).lowerHeadsetStack
    expect(parseBikeFile(file).ok).toBe(true)
  })

  it('accepts a partial published block and a year', () => {
    const file = trailFile() as Mutable
    ;(file as Record<string, unknown>).year = 2025
    file.configurations[0]!.published = { wheelbase: 1230 } as never
    expect(parseBikeFile(file).ok).toBe(true)
  })

  it('accepts fork travel, which is optional (a rigid fork omits it)', () => {
    const file = trailFile() as Mutable
    ;(file.configurations[0]!.fork as Record<string, unknown>).travel = 130
    const result = parseBikeFile(file)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.bike.configurations[0]?.fork.travel).toBe(130)
  })

  it('rejects implausible fork travel', () => {
    for (const travel of [0, -10, 400]) {
      expectInvalid((f) => {
        ;(f.configurations[0]!.fork as Record<string, unknown>).travel = travel
      }, 'configurations.0.fork.travel')
    }
  })

  it('rejects a missing required field', () => {
    expectInvalid((f) => delete (f as Partial<Mutable>).brand, 'brand')
    expectInvalid(
      (f) => delete (f.configurations[0]!.frame as Partial<{ reach: number }>).reach,
      'reach',
    )
  })

  it('rejects a bad rim value', () => {
    expectInvalid((f) => {
      ;(f.configurations[0]!.wheels.rear as { rim: string }).rim = '650b'
    }, 'configurations.0.wheels.rear.rim')
  })

  it('rejects a bad category', () => {
    expectInvalid((f) => {
      f.category = 'bmx'
    }, 'category')
  })

  it('rejects the wrong schemaVersion', () => {
    expectInvalid((f) => {
      ;(f as Record<string, unknown>).schemaVersion = 2
    }, 'schemaVersion')
  })

  it('rejects a defaultConfiguration with no matching id', () => {
    expectInvalid((f) => {
      f.defaultConfiguration = 'low'
    }, 'defaultConfiguration')
  })

  it('rejects duplicate configuration ids', () => {
    expectInvalid((f) => {
      f.configurations.push({ ...f.configurations[0]!, label: 'Copy' })
    }, 'Duplicate configuration id "standard"')
  })

  it('rejects implausible numbers', () => {
    expectInvalid((f) => {
      f.configurations[0]!.frame.headAngle = 120
    }, 'headAngle')
    expectInvalid((f) => {
      f.configurations[0]!.frame.reach = -5
    }, 'reach')
  })

  it('never throws, even on garbage input', () => {
    for (const input of [undefined, null, 42, 'bike', [], { configurations: 'nope' }]) {
      const result = parseBikeFile(input)
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.errors.every((e) => typeof e === 'string')).toBe(true)
    }
  })

  it('produces geometry that can be passed straight to solve', () => {
    const result = parseBikeFile(trailFile())
    if (!result.ok) throw new Error(result.errors.join('\n'))
    expect(solve(result.bike.configurations[0]!).ok).toBe(true)
  })
})

/** A Horst 4-bar matching the trail frame above (axle at chainstay 435, drop 30). */
const horst = () => ({
  points: {
    main: { x: -60, y: 70 },
    horst: { x: -390, y: 15 },
    axle: { x: -433.964, y: 30 },
    seatstayTop: { x: -110, y: 330 },
    rockerPivot: { x: -50, y: 320 },
    shockFrame: { x: 140, y: 150 },
    shockRocker: { x: -50, y: 360 },
  },
  bodies: [
    { id: 'frame', points: ['main', 'rockerPivot', 'shockFrame'] },
    { id: 'chainstay', points: ['main', 'horst'] },
    { id: 'seatstay', points: ['horst', 'axle', 'seatstayTop'] },
    { id: 'rocker', points: ['rockerPivot', 'seatstayTop', 'shockRocker'] },
  ],
  shock: { bodyEye: 'shockFrame', shaftEye: 'shockRocker', eyeToEye: 210, stroke: 55 },
  rearAxle: 'axle',
  caliperBody: 'seatstay',
  drivetrain: { chainring: 32, cogs: [10, 12, 14, 16, 18, 21, 24, 28, 33, 39, 45, 52] },
})

type Suspension = ReturnType<typeof horst>

function expectInvalidSuspension(mutate: (s: Suspension) => void, pathFragment: string) {
  expectInvalid((f) => {
    const suspension = horst()
    mutate(suspension)
    ;(f.configurations[0] as Record<string, unknown>).suspension = suspension
  }, pathFragment)
}

describe('parseBikeFile: suspension', () => {
  it('accepts a configuration with a suspension block', () => {
    const file = trailFile() as Mutable
    ;(file.configurations[0] as Record<string, unknown>).suspension = horst()
    const result = parseBikeFile(file)
    expect(result.ok ? null : result.errors).toBeNull()
    if (result.ok) expect(result.bike.configurations[0]?.suspension?.rearAxle).toBe('axle')
  })

  it('rejects a body that references an unknown point', () => {
    expectInvalidSuspension((s) => {
      s.bodies[1]!.points.push('nowhere')
    }, 'configurations.0.suspension.bodies.1.points.2: Unknown point "nowhere"')
  })

  it('rejects shock eyes and a rear axle that are unknown points', () => {
    expectInvalidSuspension((s) => {
      s.shock.bodyEye = 'nope'
    }, 'suspension.shock.bodyEye: Unknown point "nope"')
    expectInvalidSuspension((s) => {
      s.rearAxle = 'nope'
    }, 'suspension.rearAxle: Unknown point "nope"')
  })

  it('rejects a shock eye that is on no body', () => {
    expectInvalidSuspension((s) => {
      ;(s.points as Record<string, { x: number; y: number }>).loose = { x: 0, y: 0 }
      s.shock.shaftEye = 'loose'
    }, 'suspension.shock.shaftEye: Point "loose" is not on any body')
  })

  it('rejects a body with fewer than two points', () => {
    expectInvalidSuspension((s) => {
      s.bodies[1]!.points = ['main']
    }, 'suspension.bodies.1.points')
  })

  it('rejects duplicate body ids and a missing frame body', () => {
    expectInvalidSuspension((s) => {
      s.bodies[2]!.id = 'chainstay'
    }, 'suspension.bodies.2.id: Duplicate body id "chainstay"')
    expectInvalidSuspension((s) => {
      s.bodies[0]!.id = 'front'
    }, 'suspension.bodies: Needs a body with id "frame"')
  })

  it('rejects a rear axle on the frame, or on more than one body', () => {
    expectInvalidSuspension((s) => {
      s.rearAxle = 'shockFrame'
    }, 'suspension.rearAxle: The rear axle must not be on the frame')
    expectInvalidSuspension((s) => {
      s.rearAxle = 'horst'
    }, 'suspension.rearAxle: The rear axle must be on exactly one body')
  })

  it('rejects an unknown caliper body', () => {
    expectInvalidSuspension((s) => {
      s.caliperBody = 'swingarm'
    }, 'suspension.caliperBody: Unknown body "swingarm"')
  })

  describe('chips', () => {
    const withChip = (s: Suspension) =>
      Object.assign(s, {
        chips: [
          {
            id: 'shockMount',
            label: 'Shock mount',
            default: 'low',
            positions: [
              { id: 'low', label: 'Low', points: {} },
              { id: 'high', label: 'High', points: { shockFrame: { x: 140, y: 158 } } },
            ],
          },
        ],
      }) as Suspension & {
        chips: {
          id: string
          default: string
          positions: { id: string; points: Record<string, { x: number; y: number }> }[]
        }[]
      }

    it('accepts chips whose overrides name existing points', () => {
      const file = trailFile() as Mutable
      ;(file.configurations[0] as Record<string, unknown>).suspension = withChip(horst())
      const result = parseBikeFile(file)
      expect(result.ok ? null : result.errors).toBeNull()
      if (result.ok) expect(result.bike.configurations[0]?.suspension?.chips).toHaveLength(1)
    })

    it('rejects duplicate chip ids', () => {
      expectInvalidSuspension((s) => {
        const { chips } = withChip(s)
        chips.push({ ...chips[0]! })
      }, 'suspension.chips.1.id: Duplicate chip id "shockMount"')
    })

    it('rejects duplicate position ids within a chip', () => {
      expectInvalidSuspension((s) => {
        withChip(s).chips[0]!.positions[1]!.id = 'low'
      }, 'suspension.chips.0.positions.1.id: Duplicate position id "low"')
    })

    it('rejects a default that names no position', () => {
      expectInvalidSuspension((s) => {
        withChip(s).chips[0]!.default = 'mid'
      }, 'suspension.chips.0.default: No position with id "mid"')
    })

    it('rejects an override of an unknown point', () => {
      expectInvalidSuspension((s) => {
        withChip(s).chips[0]!.positions[1]!.points.nowhere = { x: 0, y: 0 }
      }, 'suspension.chips.0.positions.1.points.nowhere: Unknown point "nowhere"')
    })
  })

  describe('idler', () => {
    it('accepts an idler on the frame or on a link', () => {
      for (const idler of [
        { point: 'main', body: 'frame', teeth: 16 },
        { point: 'main', body: 'chainstay', teeth: 16 },
      ]) {
        const file = trailFile() as Mutable
        ;(file.configurations[0] as Record<string, unknown>).suspension = { ...horst(), idler }
        const result = parseBikeFile(file)
        expect(result.ok ? null : result.errors).toBeNull()
        if (result.ok) expect(result.bike.configurations[0]?.suspension?.idler).toEqual(idler)
      }
    })

    it('rejects an unknown idler point or body', () => {
      expectInvalidSuspension((s) => {
        Object.assign(s, { idler: { point: 'nope', body: 'frame', teeth: 16 } })
      }, 'suspension.idler.point: Unknown point "nope"')
      expectInvalidSuspension((s) => {
        Object.assign(s, { idler: { point: 'main', body: 'swingarm', teeth: 16 } })
      }, 'suspension.idler.body: Unknown body "swingarm"')
    })

    it('rejects an idler point that is not on its body', () => {
      expectInvalidSuspension((s) => {
        Object.assign(s, { idler: { point: 'horst', body: 'frame', teeth: 16 } })
      }, 'suspension.idler.point: Point "horst" is not on body "frame"')
    })

    it('rejects non-integer idler teeth', () => {
      expectInvalidSuspension((s) => {
        Object.assign(s, { idler: { point: 'main', body: 'frame', teeth: 14.5 } })
      }, 'suspension.idler.teeth')
    })
  })

  describe('jackshaft', () => {
    it('accepts a jackshaft on the frame or on a link, alongside an idler', () => {
      for (const extra of [
        { jackshaft: { point: 'main', body: 'frame', inputTeeth: 18, outputTeeth: 14 } },
        { jackshaft: { point: 'horst', body: 'chainstay', inputTeeth: 18, outputTeeth: 14 } },
        {
          jackshaft: { point: 'rockerPivot', body: 'frame', inputTeeth: 18, outputTeeth: 14 },
          idler: { point: 'main', body: 'frame', teeth: 16 },
        },
      ]) {
        const file = trailFile() as Mutable
        ;(file.configurations[0] as Record<string, unknown>).suspension = { ...horst(), ...extra }
        const result = parseBikeFile(file)
        expect(result.ok ? null : result.errors).toBeNull()
        if (result.ok) {
          expect(result.bike.configurations[0]?.suspension?.jackshaft).toEqual(extra.jackshaft)
        }
      }
    })

    it('rejects an unknown jackshaft point or body', () => {
      expectInvalidSuspension((s) => {
        Object.assign(s, {
          jackshaft: { point: 'nope', body: 'frame', inputTeeth: 18, outputTeeth: 14 },
        })
      }, 'suspension.jackshaft.point: Unknown point "nope"')
      expectInvalidSuspension((s) => {
        Object.assign(s, {
          jackshaft: { point: 'main', body: 'swingarm', inputTeeth: 18, outputTeeth: 14 },
        })
      }, 'suspension.jackshaft.body: Unknown body "swingarm"')
    })

    it('rejects a jackshaft point that is not on its body', () => {
      expectInvalidSuspension((s) => {
        Object.assign(s, {
          jackshaft: { point: 'horst', body: 'frame', inputTeeth: 18, outputTeeth: 14 },
        })
      }, 'suspension.jackshaft.point: Point "horst" is not on body "frame"')
    })

    it('rejects non-integer sprocket teeth', () => {
      expectInvalidSuspension((s) => {
        Object.assign(s, {
          jackshaft: { point: 'main', body: 'frame', inputTeeth: 18.5, outputTeeth: 14 },
        })
      }, 'suspension.jackshaft.inputTeeth')
      expectInvalidSuspension((s) => {
        Object.assign(s, {
          jackshaft: { point: 'main', body: 'frame', inputTeeth: 18, outputTeeth: 0 },
        })
      }, 'suspension.jackshaft.outputTeeth')
    })
  })

  describe('outlines', () => {
    const vertex = (a: string, b: string, u: number, v: number) => ({ a, b, u, v })
    const triangle = (a: string, b: string) => [
      vertex(a, b, 0, 0.2),
      vertex(a, b, 1, 0.2),
      vertex(a, b, 0.5, -0.3),
    ]
    type Outline = { body: string; path: ReturnType<typeof vertex>[]; holes?: unknown[] }
    const withOutlines = (s: Suspension, outlines: Outline[]) => Object.assign(s, { outlines })

    it('accepts outlines on links and on the frame, which may also use landmarks', () => {
      const outlines: Outline[] = [
        { body: 'rocker', path: triangle('rockerPivot', 'shockRocker') },
        {
          body: 'frame',
          path: [...triangle('bb', 'headTubeTop'), vertex('main', 'seatTubeTop', 0.5, 0)],
          holes: [triangle('headTubeBottom', 'shockFrame')],
        },
      ]
      const file = trailFile() as Mutable
      ;(file.configurations[0] as Record<string, unknown>).suspension = withOutlines(
        horst(),
        outlines,
      )
      const result = parseBikeFile(file)
      expect(result.ok ? null : result.errors).toBeNull()
      if (result.ok) expect(result.bike.configurations[0]?.suspension?.outlines).toEqual(outlines)
    })

    it('rejects an unknown body', () => {
      expectInvalidSuspension((s) => {
        withOutlines(s, [{ body: 'swingarm', path: triangle('main', 'horst') }])
      }, 'suspension.outlines.0.body: Unknown body "swingarm"')
    })

    it('rejects an anchor that is not on the body', () => {
      expectInvalidSuspension((s) => {
        withOutlines(s, [{ body: 'rocker', path: triangle('rockerPivot', 'axle') }])
      }, 'suspension.outlines.0.path.0.b: Point "axle" is not on body "rocker"')
      // Landmarks are only anchors for the frame.
      expectInvalidSuspension((s) => {
        withOutlines(s, [{ body: 'chainstay', path: triangle('main', 'bb') }])
      }, 'suspension.outlines.0.path.0.b: Point "bb" is not on body "chainstay"')
      expectInvalidSuspension((s) => {
        withOutlines(s, [
          {
            body: 'frame',
            path: triangle('bb', 'headTubeTop'),
            holes: [triangle('bb', 'nowhere')],
          },
        ])
      }, 'suspension.outlines.0.holes.0.0.b: "nowhere" is not a point on "frame" or a frame landmark')
    })

    it('rejects a vertex anchored to the same point twice', () => {
      expectInvalidSuspension((s) => {
        withOutlines(s, [{ body: 'rocker', path: triangle('rockerPivot', 'rockerPivot') }])
      }, 'suspension.outlines.0.path.0: A vertex needs two different anchors')
    })

    it('rejects a path or hole with fewer than 3 vertices', () => {
      expectInvalidSuspension((s) => {
        withOutlines(s, [{ body: 'rocker', path: triangle('rockerPivot', 'shockRocker').slice(1) }])
      }, 'suspension.outlines.0.path')
      expectInvalidSuspension((s) => {
        withOutlines(s, [
          {
            body: 'rocker',
            path: triangle('rockerPivot', 'shockRocker'),
            holes: [triangle('rockerPivot', 'shockRocker').slice(1)],
          },
        ])
      }, 'suspension.outlines.0.holes.0')
    })
  })

  describe('provenance', () => {
    const withProvenance = (provenance: unknown) => {
      const file = trailFile() as Mutable
      ;(file.configurations[0] as Record<string, unknown>).suspension = { ...horst(), provenance }
      return parseBikeFile(file)
    }

    it('accepts a source and uncertainty per point, with an optional note', () => {
      const result = withProvenance({
        main: { source: 'photo', uncertainty: 8 },
        axle: { source: 'typed', uncertainty: 0, note: 'From the chainstay and BB drop' },
      })
      expect(result.ok ? null : result.errors).toBeNull()
    })

    it('rejects an unknown point, source or a negative uncertainty', () => {
      expect(withProvenance({ nowhere: { source: 'photo', uncertainty: 5 } })).toEqual({
        ok: false,
        errors: [expect.stringContaining('provenance.nowhere: Unknown point "nowhere"')],
      })
      expect(withProvenance({ main: { source: 'guessed', uncertainty: 5 } }).ok).toBe(false)
      expect(withProvenance({ main: { source: 'photo', uncertainty: -1 } }).ok).toBe(false)
    })
  })

  it('rejects non-integer or descending cogs', () => {
    expectInvalidSuspension((s) => {
      s.drivetrain.cogs = [10, 12.5]
    }, 'suspension.drivetrain.cogs.1')
    expectInvalidSuspension((s) => {
      s.drivetrain.cogs = [12, 10]
    }, 'suspension.drivetrain.cogs: Cogs must be in ascending order')
  })
})

const airSpring = () => ({
  type: 'air',
  pistonDiameter: 36,
  positiveLength: 131,
  negativeLength: 20,
  spacerVolume: 3,
  spacers: 1,
  maxSpacers: 6,
})

describe('parseBikeFile: springs', () => {
  const withFork = (fork: Record<string, unknown>) => {
    const file = trailFile() as Mutable
    Object.assign(file.configurations[0]!.fork, fork)
    return parseBikeFile(file)
  }
  const withShockSpring = (spring: unknown) => {
    const file = trailFile() as Mutable
    const suspension = horst()
    ;(suspension.shock as Record<string, unknown>).spring = spring
    ;(file.configurations[0] as Record<string, unknown>).suspension = suspension
    return parseBikeFile(file)
  }

  it('accepts a coil or an air spring on the shock and the fork', () => {
    const forkAir = { ...airSpring(), positiveLength: 220, spacerVolume: 8 }
    for (const [shock, fork] of [
      [{ type: 'coil' }, { type: 'coil' }],
      [airSpring(), forkAir],
    ]) {
      expect(withShockSpring(shock)).toMatchObject({ ok: true })
      expect(withFork({ travel: 150, spring: fork })).toMatchObject({ ok: true })
    }
  })

  it('accepts an air spring with a polytropic index and equalisation stroke', () => {
    const spring = { ...airSpring(), polytropicIndex: 1.4, equalisationStroke: 2 }
    const result = withShockSpring(spring)
    expect(result.ok ? null : result.errors).toBeNull()
    if (result.ok) expect(result.bike.configurations[0]?.suspension?.shock.spring).toEqual(spring)
  })

  it('rejects a fork spring without fork travel', () => {
    expectInvalid((f) => {
      ;(f.configurations[0]!.fork as Record<string, unknown>).spring = { type: 'coil' }
    }, 'configurations.0.fork.spring: A fork spring needs fork travel')
  })

  it('rejects an unknown spring type and a missing air parameter', () => {
    expect(withShockSpring({ type: 'leaf' }).ok).toBe(false)
    const partial: Partial<ReturnType<typeof airSpring>> = airSpring()
    delete partial.pistonDiameter
    expect(withShockSpring(partial).ok).toBe(false)
  })

  it('rejects more spacers than fit, and negative or fractional spacer counts', () => {
    for (const spacers of [7, -1, 1.5]) {
      const result = withShockSpring({ ...airSpring(), spacers })
      expect(result.ok ? null : result.errors.join('\n')).toContain('suspension.shock.spring')
    }
  })

  it('rejects a positive chamber that the stroke would exhaust with every spacer fitted', () => {
    // 36 mm piston, 55 mm stroke: 60 mm of chamber less 6 × 3 cm³ (≈ 17.7 mm) leaves too little.
    const result = withShockSpring({ ...airSpring(), positiveLength: 60 })
    expect(result.ok ? null : result.errors.join('\n')).toContain(
      'suspension.shock.spring.positiveLength',
    )
    expect(withFork({ travel: 150, spring: { ...airSpring(), positiveLength: 150 } }).ok).toBe(
      false,
    )
  })
})

describe('published JSON Schema', () => {
  const committedPath = resolve(JSON_SCHEMA_PATH)

  it('declares Draft 2020-12', () => {
    expect(JSON.parse(emitBikeJsonSchema()).$schema).toBe(
      'https://json-schema.org/draft/2020-12/schema',
    )
  })

  it('matches the committed file (run `pnpm schema:emit` if this fails)', () => {
    expect(readFileSync(committedPath, 'utf8')).toBe(emitBikeJsonSchema())
  })
})
