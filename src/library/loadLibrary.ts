/**
 * Browser-side library loading: fetches the generated index and size files
 * from `/bikes/` and validates bike files with the schema. Never throws.
 */
import { parseBikeFile, SCHEMA_VERSION, type BikeFile } from './bikeSchema'
import type { LibraryIndex } from './buildLibrary'

const BIKES_URL = `${import.meta.env.BASE_URL}bikes/`

export type Loaded<T> = { ok: true; value: T } | { ok: false; message: string }

async function fetchJson(path: string): Promise<Loaded<unknown>> {
  let response: Response
  try {
    response = await fetch(BIKES_URL + path)
  } catch {
    return { ok: false, message: `Couldn't load ${path}: network error.` }
  }
  if (!response.ok) {
    return {
      ok: false,
      message: `Couldn't load ${path}: ${response.status} ${response.statusText}`.trim(),
    }
  }
  try {
    return { ok: true, value: await response.json() }
  } catch {
    return { ok: false, message: `Couldn't load ${path}: it isn't valid JSON.` }
  }
}

export async function loadIndex(): Promise<Loaded<LibraryIndex>> {
  const path = 'index.json'
  const loaded = await fetchJson(path)
  if (!loaded.ok) return loaded
  const index = loaded.value as Partial<LibraryIndex> | null
  if (index?.schemaVersion !== SCHEMA_VERSION || !Array.isArray(index.brands)) {
    return { ok: false, message: `Couldn't load ${path}: unexpected format.` }
  }
  return { ok: true, value: index as LibraryIndex }
}

/** Loads a size file by its index path and validates it against the schema. */
export async function loadBike(path: string): Promise<Loaded<BikeFile>> {
  const loaded = await fetchJson(path)
  if (!loaded.ok) return loaded
  const parsed = parseBikeFile(loaded.value)
  if (!parsed.ok) {
    return {
      ok: false,
      message: `The bike file ${path} is invalid, so it wasn't loaded. ${parsed.errors.join('; ')}`,
    }
  }
  return { ok: true, value: parsed.bike }
}
