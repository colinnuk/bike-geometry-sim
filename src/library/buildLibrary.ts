/**
 * Library build: scans `<brand>/<model-year>/<size>.json` under a root folder,
 * validates every file, solves every configuration and builds the index.
 * Node only (reads the filesystem); the CLI is scripts/library.ts.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { solve } from '../geometry/solve.ts'
import { checkSuspension } from '../suspension/kinematics.ts'
import { parseBikeFile, SCHEMA_VERSION, type BikeFile, type Category } from './bikeSchema.ts'
import { crossCheck } from './crossCheck.ts'

/** File name of the generated index, written at the library root. */
export const INDEX_FILE = 'index.json'

export interface LibraryIndex {
  schemaVersion: typeof SCHEMA_VERSION
  brands: IndexBrand[]
}

export interface IndexBrand {
  name: string
  models: IndexModel[]
}

export interface IndexModel {
  name: string
  year: number | null
  /** Model-year folder, relative to the library root. */
  folder: string
  category: Category
  sizes: IndexSize[]
}

export interface IndexSize {
  size: string
  /** Size file, relative to the library root, with `/` separators. */
  path: string
}

export interface LibraryProblem {
  path: string
  message: string
}

export interface LibraryBuild {
  index: LibraryIndex
  errors: LibraryProblem[]
  warnings: LibraryProblem[]
}

const SIZE_ORDER = ['XXS', 'XS', 'S', 'S/M', 'M', 'M/L', 'L', 'XL', 'XXL']

function compareSizes(a: string, b: string): number {
  const ra = SIZE_ORDER.indexOf(a.toUpperCase())
  const rb = SIZE_ORDER.indexOf(b.toUpperCase())
  if (ra !== -1 && rb !== -1) return ra - rb
  if (ra !== -1 || rb !== -1) return ra === -1 ? 1 : -1
  return a.localeCompare(b, 'en', { numeric: true })
}

function compareModels(a: IndexModel, b: IndexModel): number {
  return a.name.localeCompare(b.name, 'en') || (a.year ?? 0) - (b.year ?? 0)
}

function listJsonFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => join(entry.parentPath, entry.name))
}

function readBike(file: string): { ok: true; bike: BikeFile } | { ok: false; message: string } {
  let json: unknown
  try {
    json = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    return { ok: false, message: `Invalid JSON: ${(e as Error).message}` }
  }
  const parsed = parseBikeFile(json)
  return parsed.ok ? parsed : { ok: false, message: parsed.errors.join('; ') }
}

export function buildLibrary(rootDir: string): LibraryBuild {
  const errors: LibraryProblem[] = []
  const warnings: LibraryProblem[] = []
  const brands = new Map<string, Map<string, IndexModel>>()

  const paths = listJsonFiles(rootDir)
    .map((file) => relative(rootDir, file).split(sep).join('/'))
    .filter((path) => path !== INDEX_FILE)
    .sort()

  for (const path of paths) {
    const parts = path.split('/')
    if (parts.length !== 3) {
      errors.push({ path, message: 'Expected the layout <brand>/<model-year>/<size>.json' })
      continue
    }

    const read = readBike(join(rootDir, path))
    if (!read.ok) {
      errors.push({ path, message: read.message })
      continue
    }
    const { bike } = read

    let solved = true
    for (const config of bike.configurations) {
      const result = solve(config)
      if (!result.ok) {
        solved = false
        errors.push({
          path,
          message: `Configuration "${config.id}": ${result.error.field}: ${result.error.message}`,
        })
        continue
      }
      if (config.suspension) {
        for (const problem of checkSuspension(config.suspension, config.frame)) {
          solved = false
          errors.push({ path, message: `Configuration "${config.id}": ${problem}` })
        }
      }
      for (const m of crossCheck(config.published, result.derived)) {
        warnings.push({
          path,
          message:
            `Configuration "${config.id}": published ${m.field} ${m.published} differs from ` +
            `solved ${m.solved.toFixed(1)} by more than ±${m.tolerance}`,
        })
      }
    }
    if (!solved) continue

    const models = brands.get(bike.brand) ?? new Map<string, IndexModel>()
    brands.set(bike.brand, models)
    const modelKey = `${bike.model}\u0000${bike.year}`
    const folder = parts.slice(0, 2).join('/')
    let model = models.get(modelKey)
    if (!model) {
      model = { name: bike.model, year: bike.year, folder, category: bike.category, sizes: [] }
      models.set(modelKey, model)
    }

    const duplicate = model.sizes.find((s) => s.size === bike.size)
    if (duplicate) {
      errors.push({
        path,
        message: `Duplicate of ${duplicate.path} (${bike.brand} ${bike.model} ${bike.year ?? ''} ${bike.size})`,
      })
      continue
    }
    if (model.folder !== folder) {
      errors.push({ path, message: `${bike.brand} ${bike.model} is already in ${model.folder}` })
      continue
    }
    model.sizes.push({ size: bike.size, path })
  }

  const index: LibraryIndex = {
    schemaVersion: SCHEMA_VERSION,
    brands: [...brands]
      .map(([name, models]) => ({
        name,
        models: [...models.values()]
          .map((model) => ({
            ...model,
            sizes: model.sizes.sort((a, b) => compareSizes(a.size, b.size)),
          }))
          .sort(compareModels),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'en')),
  }
  return { index, errors, warnings }
}
