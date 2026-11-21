import type { IndexModel, LibraryIndex } from './buildLibrary'

/** A size file picked from the index. Models are identified by their folder. */
export interface Selection {
  brand: string
  folder: string
  size: string
  /** Size file path relative to the library root. */
  path: string
}

export type SelectionRequest = Partial<Omit<Selection, 'path'>>

/** The bike the app opens on. */
export const INITIAL_SELECTION: SelectionRequest = {
  brand: 'Generic',
  folder: 'generic/trail',
  size: 'M',
}

/**
 * Resolves a (partial) request against the index. Each level keeps the
 * requested option when it exists there, otherwise falls back to the first
 * option, so changing an upstream select picks the first valid downstream one.
 */
export function resolveSelection(index: LibraryIndex, request: SelectionRequest): Selection | null {
  const brand = index.brands.find((b) => b.name === request.brand) ?? index.brands[0]
  const model = brand?.models.find((m) => m.folder === request.folder) ?? brand?.models[0]
  const size = model?.sizes.find((s) => s.size === request.size) ?? model?.sizes[0]
  if (!brand || !model || !size) return null
  return { brand: brand.name, folder: model.folder, size: size.size, path: size.path }
}

export function modelLabel(model: IndexModel): string {
  return model.year === null ? model.name : `${model.name} ${model.year}`
}
