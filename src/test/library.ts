import { vi } from 'vitest'
import type { Geometry } from '../geometry/solve'
import type { BikeConfiguration, BikeFile } from '../library/bikeSchema'
import type { LibraryIndex } from '../library/buildLibrary'
import { GENERIC_TRAIL, GENERIC_TRAIL_SUSPENSION } from './genericTrail'

/** Served as a network failure (fetch rejects) instead of a response. */
export const NETWORK_ERROR = Symbol('network error')

function bike(
  brand: string,
  model: string,
  year: number | null,
  size: string,
  defaultConfiguration: string,
  configurations: BikeConfiguration[],
): BikeFile {
  return {
    $schema: '/schema/bike.schema.json',
    schemaVersion: 1,
    brand,
    model,
    year,
    size,
    category: 'trail',
    source: { url: null, notes: null },
    defaultConfiguration,
    configurations,
  }
}

function config(id: string, label: string, geometry: Geometry): BikeConfiguration {
  return { id, label, ...geometry }
}

function withFrame(frame: Partial<Geometry['frame']>, base: Geometry = GENERIC_TRAIL): Geometry {
  return { ...base, frame: { ...base.frame, ...frame } }
}

/** Acme Ridge 2025: two sizes, each with a High and a Low (default) flip-chip setting. */
export const ACME_RIDGE_S_LOW = withFrame({ reach: 430, stack: 610, headAngle: 64, bbDrop: 35 })
export const ACME_RIDGE_L_LOW = withFrame({ reach: 495, stack: 640, headAngle: 64, bbDrop: 35 })
export const ACME_RIDGE_L_HIGH = withFrame({ reach: 500, stack: 635, headAngle: 64.5, bbDrop: 28 })
/** Generic Hardtail M: a 130 mm suspension fork (matches the seed library file). */
export const GENERIC_HARDTAIL: Geometry = {
  frame: {
    stack: 630,
    reach: 460,
    headAngle: 65,
    seatAngle: 75.5,
    headTubeLength: 110,
    seatTubeLength: 420,
    chainstayLength: 430,
    bbDrop: 50,
  },
  fork: { axleToCrown: 551, offset: 44, lowerHeadsetStack: 0, travel: 130 },
  wheels: {
    front: { rim: '29', tyreWidth: 58 },
    rear: { rim: '29', tyreWidth: 58 },
  },
}
/** Generic XC M. */
export const GENERIC_XC = withFrame({ reach: 450, stack: 600, headAngle: 67, chainstayLength: 430 })

export const INDEX: LibraryIndex = {
  schemaVersion: 1,
  brands: [
    {
      name: 'Acme',
      models: [
        {
          name: 'Ridge',
          year: 2025,
          folder: 'acme/ridge-2025',
          category: 'trail',
          sizes: [
            { size: 'S', path: 'acme/ridge-2025/S.json' },
            { size: 'L', path: 'acme/ridge-2025/L.json' },
          ],
        },
      ],
    },
    {
      name: 'Generic',
      models: [
        {
          name: 'Hardtail',
          year: null,
          folder: 'generic/hardtail',
          category: 'trail',
          sizes: [{ size: 'M', path: 'generic/hardtail/M.json' }],
        },
        {
          name: 'Trail',
          year: null,
          folder: 'generic/trail',
          category: 'trail',
          sizes: [{ size: 'M', path: 'generic/trail/M.json' }],
        },
        {
          name: 'XC',
          year: null,
          folder: 'generic/xc',
          category: 'xc',
          sizes: [{ size: 'M', path: 'generic/xc/M.json' }],
        },
      ],
    },
  ],
}

/** In-memory library, keyed by path under `/bikes/`. */
export const LIBRARY: Record<string, unknown> = {
  'index.json': INDEX,
  'generic/trail/M.json': bike('Generic', 'Trail', null, 'M', 'standard', [
    {
      ...config('standard', 'Standard', {
        ...GENERIC_TRAIL,
        fork: { ...GENERIC_TRAIL.fork, travel: 150 },
      }),
      suspension: GENERIC_TRAIL_SUSPENSION,
    },
  ]),
  'generic/hardtail/M.json': bike('Generic', 'Hardtail', null, 'M', 'standard', [
    config('standard', 'Standard', GENERIC_HARDTAIL),
  ]),
  'generic/xc/M.json': bike('Generic', 'XC', null, 'M', 'standard', [
    config('standard', 'Standard', GENERIC_XC),
  ]),
  'acme/ridge-2025/S.json': bike('Acme', 'Ridge', 2025, 'S', 'low', [
    config('high', 'High', withFrame({ headAngle: 64.5, bbDrop: 28 }, ACME_RIDGE_S_LOW)),
    config('low', 'Low', ACME_RIDGE_S_LOW),
  ]),
  'acme/ridge-2025/L.json': bike('Acme', 'Ridge', 2025, 'L', 'low', [
    config('high', 'High', ACME_RIDGE_L_HIGH),
    config('low', 'Low', ACME_RIDGE_L_LOW),
  ]),
}

/**
 * Stubs `fetch` to serve `files` (keyed by path under `/bikes/`). Unknown
 * paths are 404s; `NETWORK_ERROR` makes the request reject.
 */
export function stubLibrary(files: Record<string, unknown> = LIBRARY) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    const path = url.replace(/^.*?\/bikes\//, '')
    if (!url.includes('/bikes/') || !(path in files)) {
      return { ok: false, status: 404, statusText: 'Not Found', json: async () => null }
    }
    const body = files[path]
    if (body === NETWORK_ERROR) throw new TypeError('Failed to fetch')
    return { ok: true, status: 200, statusText: 'OK', json: async () => structuredClone(body) }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
