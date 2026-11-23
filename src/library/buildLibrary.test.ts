// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { chipCombinations, sweepSuspension } from '../suspension/kinematics'
import { parseBikeFile } from './bikeSchema'
import { buildLibrary } from './buildLibrary'

// Solver output for this geometry: wheelbase ≈ 1237, trail ≈ 129,
// bbHeight ≈ 342, effectiveTopTube ≈ 614, frontCentre ≈ 803.
function bikeFile(overrides: Record<string, unknown> = {}) {
  return {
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
        fork: { axleToCrown: 571, offset: 44 },
        wheels: { front: { rim: '29', tyreWidth: 61 }, rear: { rim: '29', tyreWidth: 61 } },
      },
    ],
    ...overrides,
  }
}

let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'bikes-'))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function put(path: string, content: unknown) {
  const file = join(root, path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
}

describe('buildLibrary', () => {
  it('indexes brands → models → sizes, sorted, with paths relative to the root', () => {
    put('generic/trail/L.json', bikeFile({ size: 'L' }))
    put('generic/trail/S.json', bikeFile({ size: 'S' }))
    put('generic/trail/M.json', bikeFile())
    put('generic/road/M.json', bikeFile({ model: 'Road', category: 'road' }))
    put('acme/ridgeline-2025/M.json', bikeFile({ brand: 'Acme', model: 'Ridgeline', year: 2025 }))

    const { index, errors, warnings } = buildLibrary(root)

    expect(errors).toEqual([])
    expect(warnings).toEqual([])
    expect(index).toEqual({
      schemaVersion: 1,
      brands: [
        {
          name: 'Acme',
          models: [
            {
              name: 'Ridgeline',
              year: 2025,
              folder: 'acme/ridgeline-2025',
              category: 'trail',
              sizes: [{ size: 'M', path: 'acme/ridgeline-2025/M.json' }],
            },
          ],
        },
        {
          name: 'Generic',
          models: [
            {
              name: 'Road',
              year: null,
              folder: 'generic/road',
              category: 'road',
              sizes: [{ size: 'M', path: 'generic/road/M.json' }],
            },
            {
              name: 'Trail',
              year: null,
              folder: 'generic/trail',
              category: 'trail',
              sizes: [
                { size: 'S', path: 'generic/trail/S.json' },
                { size: 'M', path: 'generic/trail/M.json' },
                { size: 'L', path: 'generic/trail/L.json' },
              ],
            },
          ],
        },
      ],
    })
  })

  it('ignores a previously generated index.json at the root', () => {
    put('generic/trail/M.json', bikeFile())
    put('index.json', { schemaVersion: 1, brands: [] })

    const { index, errors } = buildLibrary(root)

    expect(errors).toEqual([])
    expect(index.brands).toHaveLength(1)
  })

  it('reports an error for a file that fails schema validation', () => {
    put('generic/trail/M.json', bikeFile({ schemaVersion: 2 }))

    const { errors } = buildLibrary(root)

    expect(errors).toHaveLength(1)
    expect(errors[0]?.path).toBe('generic/trail/M.json')
    expect(errors[0]?.message).toMatch(/schemaVersion/)
  })

  it('reports an error for a file that is not valid JSON', () => {
    put('generic/trail/M.json', '{ not json')

    const { errors } = buildLibrary(root)

    expect(errors).toEqual([
      { path: 'generic/trail/M.json', message: expect.stringMatching(/JSON/) },
    ])
  })

  it('reports an error for a file outside <brand>/<model-year>/<size>.json', () => {
    put('generic/M.json', bikeFile())

    const { errors } = buildLibrary(root)

    expect(errors).toEqual([{ path: 'generic/M.json', message: expect.stringMatching(/layout/) }])
  })

  it('reports an error for a duplicate brand/model/year/size', () => {
    put('generic/trail/M.json', bikeFile())
    put('generic/trail-copy/M.json', bikeFile())

    const { index, errors } = buildLibrary(root)

    expect(errors).toEqual([
      { path: 'generic/trail/M.json', message: expect.stringMatching(/[Dd]uplicate/) },
    ])
    expect(index.brands[0]?.models[0]?.sizes).toHaveLength(1)
  })

  it('reports an error for a configuration the solver rejects', () => {
    const bike = bikeFile()
    const config = bike.configurations[0]!
    bike.configurations = [{ ...config, frame: { ...config.frame, chainstayLength: 25 } }]
    put('generic/trail/M.json', bike)

    const { errors } = buildLibrary(root)

    expect(errors).toEqual([
      {
        path: 'generic/trail/M.json',
        message: expect.stringMatching(/standard.*chainstayLength/),
      },
    ])
  })

  it('warns, without failing, when a published value is outside the tolerance', () => {
    const bike = bikeFile()
    bike.configurations = [
      { ...bike.configurations[0]!, published: { wheelbase: 1237, trail: 140 } } as never,
    ]
    put('generic/trail/M.json', bike)

    const { index, errors, warnings } = buildLibrary(root)

    expect(errors).toEqual([])
    expect(warnings).toEqual([
      { path: 'generic/trail/M.json', message: expect.stringMatching(/standard.*trail.*140/) },
    ])
    expect(index.brands).toHaveLength(1)
  })

  describe('suspension', () => {
    /** Horst 4-bar for the trail frame above: axle at chainstay 435, BB drop 30. */
    const horst = () => ({
      points: {
        main: { x: -55, y: 65 },
        horst: { x: -392, y: 12 },
        axle: { x: -433.964, y: 30 },
        seatstayTop: { x: -130, y: 345 },
        rockerPivot: { x: -60, y: 330 },
        shockFrame: { x: 82, y: 209 },
        shockRocker: { x: -53, y: 370 },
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
      drivetrain: { chainring: 32, cogs: [10, 52] },
    })

    function buildWith(mutate: (s: ReturnType<typeof horst>) => void = () => {}) {
      const suspension = horst()
      mutate(suspension)
      const bike = bikeFile()
      bike.configurations = [{ ...bike.configurations[0]!, suspension } as never]
      put('generic/trail/M.json', bike)
      return buildLibrary(root)
    }

    it('accepts a linkage that matches the frame and assembles over the stroke', () => {
      const { index, errors } = buildWith()
      expect(errors).toEqual([])
      expect(index.brands).toHaveLength(1)
    })

    it('fails when the rear axle point does not match chainstay and BB drop', () => {
      const { index, errors } = buildWith((s) => {
        s.points.axle = { x: -433.964, y: 31 }
      })
      expect(errors).toEqual([
        {
          path: 'generic/trail/M.json',
          message: expect.stringMatching(
            /Configuration "standard": rear axle "axle" is 1\.0 mm from .*chainstayLength 435.*bbDrop 30/,
          ),
        },
      ])
      expect(index.brands).toEqual([])
    })

    it('fails when the shock eyes are not eyeToEye apart at top-out', () => {
      const { errors } = buildWith((s) => {
        s.shock.eyeToEye = 211
      })
      expect(errors).toEqual([
        {
          path: 'generic/trail/M.json',
          message: expect.stringMatching(
            /Configuration "standard": shock eyes are 210\.1 mm apart at top-out, not eyeToEye 211/,
          ),
        },
      ])
    })

    it('fails when the linkage does not assemble over the full stroke', () => {
      const { errors } = buildWith((s) => {
        s.shock.stroke = 120
      })
      expect(errors).toEqual([
        {
          path: 'generic/trail/M.json',
          message: expect.stringMatching(/Configuration "standard": .*at stroke \d+(\.\d)? mm/),
        },
      ])
    })

    it('fails when wheel travel does not keep increasing with stroke', () => {
      // Move the shock to the other side of the rocker pivot, so compressing
      // it drives the rear wheel down.
      const { errors } = buildWith((s) => {
        s.points.shockRocker = { x: -67, y: 290 }
        s.points.shockFrame = { x: -67 + 210, y: 290 }
        s.shock.stroke = 30
      })
      expect(errors).toEqual([
        {
          path: 'generic/trail/M.json',
          message: expect.stringMatching(
            /Configuration "standard": wheel travel stops increasing at stroke 0\.5 mm/,
          ),
        },
      ])
    })

    it('checks every chip combination, naming the one that fails', () => {
      const { index, errors } = buildWith((s) => {
        Object.assign(s, {
          chips: [
            {
              id: 'shockMount',
              label: 'Shock mount',
              default: 'low',
              positions: [
                { id: 'low', label: 'Low', points: {} },
                // Far beyond the rocker's reach: nothing assembles at eyeToEye.
                { id: 'broken', label: 'Broken', points: { shockFrame: { x: 400, y: 209 } } },
              ],
            },
            {
              id: 'axle',
              label: 'Axle',
              default: 'short',
              positions: [
                { id: 'short', label: 'Short', points: {} },
                { id: 'long', label: 'Long', points: { axle: { x: -443.964, y: 30 } } },
              ],
            },
          ],
        })
      })
      expect(errors).toEqual([
        {
          path: 'generic/trail/M.json',
          message: expect.stringMatching(
            /^Configuration "standard": chips "Shock mount: Broken, Axle: Short": Linkage does not assemble at stroke 0 mm/,
          ),
        },
        {
          path: 'generic/trail/M.json',
          message: expect.stringMatching(
            /^Configuration "standard": chips "Shock mount: Broken, Axle: Long": Linkage does not assemble/,
          ),
        },
      ])
      expect(index.brands).toEqual([])
    })

    describe('jackshaft', () => {
      /** A jackshaft on the frame behind the BB, and an idler on the frame below the chain line. */
      const withJackshaft = (s: ReturnType<typeof horst>) => {
        Object.assign(s.points, { jack: { x: -40, y: 140 }, idler: { x: -200, y: 60 } })
        s.bodies[0]!.points.push('jack', 'idler')
        Object.assign(s, {
          jackshaft: { point: 'jack', body: 'frame', inputTeeth: 18, outputTeeth: 14 },
          idler: { point: 'idler', body: 'frame', teeth: 14 },
        })
      }

      it('accepts a jackshaft alongside an idler', () => {
        const { index, errors } = buildWith(withJackshaft)
        expect(errors).toEqual([])
        expect(index.brands).toHaveLength(1)
      })

      it('accepts a jackshaft on a link', () => {
        const { errors } = buildWith((s) => {
          Object.assign(s, {
            jackshaft: { point: 'main', body: 'chainstay', inputTeeth: 18, outputTeeth: 14 },
          })
        })
        expect(errors).toEqual([])
      })

      it('rejects a jackshaft point that is not on its body', () => {
        const { errors } = buildWith((s) => {
          Object.assign(s, {
            jackshaft: { point: 'horst', body: 'frame', inputTeeth: 18, outputTeeth: 14 },
          })
        })
        expect(errors).toEqual([
          {
            path: 'generic/trail/M.json',
            message: expect.stringContaining(
              'configurations.0.suspension.jackshaft.point: Point "horst" is not on body "frame"',
            ),
          },
        ])
      })

      it('checks the main chain is computable for every chip combination', () => {
        const { errors } = buildWith((s) => {
          withJackshaft(s)
          Object.assign(s, {
            chips: [
              {
                id: 'idler',
                label: 'Idler',
                default: 'low',
                positions: [
                  { id: 'low', label: 'Low', points: {} },
                  // Concentric with the jackshaft: no tangent run between them.
                  { id: 'onShaft', label: 'On shaft', points: { idler: { x: -40, y: 140 } } },
                ],
              },
            ],
          })
        })
        expect(errors).toEqual([
          {
            path: 'generic/trail/M.json',
            message: expect.stringMatching(
              /^Configuration "standard": chips "Idler: On shaft": main chain has no tangent run .* at stroke 0 mm/,
            ),
          },
        ])
      })
    })

    it('reports bad references from the schema with their path', () => {
      const { errors } = buildWith((s) => {
        s.caliperBody = 'swingarm'
      })
      expect(errors).toEqual([
        {
          path: 'generic/trail/M.json',
          message: expect.stringContaining('configurations.0.suspension.caliperBody'),
        },
      ])
    })
  })

  it('accepts the committed seed library with no errors or warnings', () => {
    const { index, errors, warnings } = buildLibrary(
      resolve(import.meta.dirname, '../../public/bikes'),
    )

    expect(errors).toEqual([])
    expect(warnings).toEqual([])
    expect(index.brands.find((b) => b.name === 'Generic')?.models.map((m) => m.name)).toEqual([
      'Downhill',
      'Enduro',
      'Enduro 6-Bar',
      'Gravel',
      'Hardtail',
      'Road',
      'Trail',
      'XC',
    ])
  })

  describe('full-suspension seeds are plausible at their default configuration', () => {
    // From the spec's seed table: rear travel ±5 mm, shock eye-to-eye × stroke, fork travel.
    const SEEDS = [
      { model: 'xc', travel: 120, shock: [190, 45], fork: 120, springs: ['air', 'air'] },
      { model: 'trail', travel: 140, shock: [210, 55], fork: 150, springs: ['air', 'air'] },
      { model: 'enduro', travel: 170, shock: [230, 65], fork: 170, springs: ['air', 'air'] },
      { model: 'enduro-6-bar', travel: 160, shock: [205, 60], fork: 160, springs: ['air', 'air'] },
      { model: 'downhill', travel: 200, shock: [250, 75], fork: 200, springs: ['coil', 'coil'] },
    ]

    it.each(SEEDS)('$model', ({ model, travel, shock, fork, springs }) => {
      const parsed = parseBikeFile(
        JSON.parse(
          readFileSync(
            resolve(import.meta.dirname, `../../public/bikes/generic/${model}/M.json`),
            'utf8',
          ),
        ),
      )
      if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
      const { bike } = parsed
      const config = bike.configurations.find((c) => c.id === bike.defaultConfiguration)!
      const suspension = config.suspension!
      expect([suspension.shock.eyeToEye, suspension.shock.stroke]).toEqual(shock)
      expect(config.fork.travel).toBe(fork)
      // The [shock, fork] spring types the file gives (an absent spring is a coil).
      expect([suspension.shock.spring?.type, config.fork.spring?.type].filter(Boolean)).toEqual(
        springs,
      )
      // Every full-suspension seed has a chip; the build checks every combination.
      expect(suspension.chips?.length).toBeGreaterThan(0)

      const result = sweepSuspension(suspension)
      if (!result.ok) throw new Error(result.error.message)
      const { samples } = result.sweep
      expect(samples.at(-1)!.wheelTravel).toBeGreaterThanOrEqual(travel - 5)
      expect(samples.at(-1)!.wheelTravel).toBeLessThanOrEqual(travel + 5)

      const start = samples[0]!.leverageRatio
      const end = samples.at(-1)!.leverageRatio
      expect(start).toBeGreaterThanOrEqual(2.3)
      expect(start).toBeLessThanOrEqual(3.4)
      const progression = ((start - end) / start) * 100
      expect(progression).toBeGreaterThanOrEqual(5)
      expect(progression).toBeLessThanOrEqual(35)
    })
  })

  it('seeds a downhill high pivot with an idler, two chips and a plausible mullet', () => {
    const parsed = parseBikeFile(
      JSON.parse(
        readFileSync(
          resolve(import.meta.dirname, '../../public/bikes/generic/downhill/M.json'),
          'utf8',
        ),
      ),
    )
    if (!parsed.ok) throw new Error(parsed.errors.join('\n'))
    const { bike } = parsed
    expect(bike.category).toBe('downhill')
    expect(bike.configurations.map((c) => [c.id, c.wheels.front.rim, c.wheels.rear.rim])).toEqual([
      ['standard', '29', '29'],
      ['mullet', '29', '27.5'],
    ])

    for (const config of bike.configurations) {
      const suspension = config.suspension!
      // A frame-mounted idler, and two chips giving four combinations.
      expect(suspension.idler?.body).toBe('frame')
      expect(chipCombinations(suspension)).toHaveLength(4)

      // The mullet carries its own linkage, as plausible as the 29er's.
      const result = sweepSuspension(suspension)
      if (!result.ok) throw new Error(result.error.message)
      const { samples } = result.sweep
      expect(samples.at(-1)!.wheelTravel).toBeGreaterThanOrEqual(195)
      expect(samples.at(-1)!.wheelTravel).toBeLessThanOrEqual(205)
      const start = samples[0]!.leverageRatio
      const progression = ((start - samples.at(-1)!.leverageRatio) / start) * 100
      expect(start).toBeGreaterThanOrEqual(2.3)
      expect(start).toBeLessThanOrEqual(3.4)
      expect(progression).toBeGreaterThanOrEqual(5)
      expect(progression).toBeLessThanOrEqual(35)
    }
  })

  it('seeds a hardtail with a 130 mm air fork, and keeps road and gravel rigid', () => {
    const seedForks = (model: string) => {
      const json = JSON.parse(
        readFileSync(
          resolve(import.meta.dirname, `../../public/bikes/generic/${model}/M.json`),
          'utf8',
        ),
      ) as { configurations: { fork: { travel?: number; spring?: { type: string } } }[] }
      return json.configurations.map((c) => c.fork)
    }
    const seedFork = (model: string) => seedForks(model).map((fork) => fork.travel)

    expect(seedFork('hardtail')).toEqual([130])
    expect(seedForks('hardtail').map((fork) => fork.spring?.type)).toEqual(['air'])
    expect(seedFork('road')).toEqual([undefined])
    expect(seedFork('gravel')).toEqual([undefined])
  })
})
