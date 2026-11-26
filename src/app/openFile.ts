/**
 * Opening a file from disk in the main view: a bike file loads with all its
 * configurations, a tracing project as the one-configuration bike exporting
 * it would give. Never throws.
 */
import { parseBikeFile, type BikeFile } from '../library/bikeSchema'
import { exportBike, fileKind, UNRECOGNISED_FILE } from '../tracing/convert'
import { parseTraceProject } from '../tracing/traceSchema'

/** Warnings are the exporter's, for a tracing project; they don't block the load. */
export type OpenFileResult =
  | { ok: true; bike: BikeFile; warnings: string[] }
  | { ok: false; errors: string[]; warnings: string[] }

/** Reads `text`, the contents of the file `name`, as a bike to load. */
export function openFile(name: string, text: string): OpenFileResult {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    return { ok: false, errors: [`${name} isn't valid JSON.`], warnings: [] }
  }
  switch (fileKind(json)) {
    case 'bike': {
      const parsed = parseBikeFile(json)
      return parsed.ok
        ? { ok: true, bike: parsed.bike, warnings: [] }
        : { ok: false, errors: parsed.errors, warnings: [] }
    }
    case 'trace': {
      // The exporter parses the project again, so these are export's checks exactly.
      const parsed = parseTraceProject(json)
      if (!parsed.ok) return { ok: false, errors: parsed.errors, warnings: [] }
      const exported = exportBike(parsed.project)
      return exported.ok ? { ok: true, bike: exported.bike, warnings: exported.warnings } : exported
    }
    case null:
      return { ok: false, errors: [`${name}: ${UNRECOGNISED_FILE}.`], warnings: [] }
  }
}
