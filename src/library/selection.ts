import type { BikeFile } from './bikeSchema'
import type { IndexModel, LibraryIndex } from './buildLibrary'

/** A size file picked from the index. Models are identified by their folder. */
export interface LibrarySelection {
  source: 'library'
  brand: string
  folder: string
  size: string
  /** Size file path relative to the library root. */
  path: string
}

/** A bike loaded this session, identified by its `loadedKey`. */
export interface LoadedSelection {
  source: 'loaded'
  key: string
}

export type Selection = LibrarySelection | LoadedSelection

export type LibraryRequest = Partial<Omit<LibrarySelection, 'source' | 'path'>>

export type SelectionRequest = LibraryRequest | LoadedSelection

/** The bike the app opens on. */
export const INITIAL_SELECTION: LibraryRequest = {
  brand: 'Generic',
  folder: 'generic/trail',
  size: 'M',
}

/**
 * Resolves a (partial) request against the index. Each level keeps the
 * requested option when it exists there, otherwise falls back to the first
 * option, so changing an upstream select picks the first valid downstream one.
 */
export function resolveSelection(
  index: LibraryIndex,
  request: LibraryRequest,
): LibrarySelection | null {
  const brand = index.brands.find((b) => b.name === request.brand) ?? index.brands[0]
  const model = brand?.models.find((m) => m.folder === request.folder) ?? brand?.models[0]
  const size = model?.sizes.find((s) => s.size === request.size) ?? model?.sizes[0]
  if (!brand || !model || !size) return null
  return {
    source: 'library',
    brand: brand.name,
    folder: model.folder,
    size: size.size,
    path: size.path,
  }
}

export function modelLabel(model: Pick<IndexModel, 'name' | 'year'>): string {
  return model.year === null ? model.name : `${model.name} ${model.year}`
}

/** A bike loaded this session: a snapshot of a bike file, under its key. */
export interface LoadedBike {
  key: string
  bike: BikeFile
}

/** Two bikes with the same brand, model, year and size are the same loaded bike. */
export function loadedKey({ brand, model, year, size }: BikeFile): string {
  return JSON.stringify([brand, model, year, size])
}

/** The loaded bike's model, without its size: its brand, model and year. */
export function loadedModelKey({ brand, model, year }: BikeFile): string {
  return JSON.stringify([brand, model, year])
}
