// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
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

  it('accepts the committed seed library with no errors or warnings', () => {
    const { index, errors, warnings } = buildLibrary(
      resolve(import.meta.dirname, '../../public/bikes'),
    )

    expect(errors).toEqual([])
    expect(warnings).toEqual([])
    expect(index.brands.find((b) => b.name === 'Generic')?.models.map((m) => m.name)).toEqual([
      'Enduro',
      'Gravel',
      'Hardtail',
      'Road',
      'Trail',
      'XC',
    ])
  })

  it('seeds a hardtail with a 130 mm fork, and keeps road and gravel rigid', () => {
    const seedFork = (model: string) => {
      const json = JSON.parse(
        readFileSync(
          resolve(import.meta.dirname, `../../public/bikes/generic/${model}/M.json`),
          'utf8',
        ),
      ) as { configurations: { fork: { travel?: number } }[] }
      return json.configurations.map((c) => c.fork.travel)
    }

    expect(seedFork('hardtail')).toEqual([130])
    expect(seedFork('road')).toEqual([undefined])
    expect(seedFork('gravel')).toEqual([undefined])
  })
})
