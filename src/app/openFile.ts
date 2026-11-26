/**
 * Opening a file from disk in the main view: a bike file loads with all its
 * configurations. Never throws.
 */
import { parseBikeFile, type BikeFile } from '../library/bikeSchema'
import { fileKind, UNRECOGNISED_FILE } from '../tracing/convert'

export type OpenFileResult = { ok: true; bike: BikeFile } | { ok: false; errors: string[] }

/** Reads `text`, the contents of the file `name`, as a bike to load. */
export function openFile(name: string, text: string): OpenFileResult {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { ok: false, errors: [`${name} isn't valid JSON.`] }
  }
  switch (fileKind(json)) {
    case 'bike': {
      const parsed = parseBikeFile(json)
      return parsed.ok ? { ok: true, bike: parsed.bike } : parsed
    }
    case 'trace':
      return {
        ok: false,
        errors: [`${name} is a tracing project, which the main view can't open yet.`],
      }
    case null:
      return { ok: false, errors: [`${name}: ${UNRECOGNISED_FILE}.`] }
  }
}
