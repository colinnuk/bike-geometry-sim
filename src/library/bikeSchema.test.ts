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
