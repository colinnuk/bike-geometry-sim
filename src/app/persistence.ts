/**
 * Remembers the last library bike and the rider's settings across reloads, in
 * localStorage. Geometry and linkage edits (Modified) aren't kept, and nor is a
 * bike opened from a file: the last library bike is restored instead. Travel
 * positions aren't settings, so the bike reopens at top-out.
 */
import { z } from 'zod'
import type { LibraryRequest } from '../library/selection'
import type { AppState } from './appState'

export const STORAGE_KEY = 'bike-geometry-sim:session'

const nullableNumber = z.number().finite().nullable()
const perEnd = z.object({ front: nullableNumber, rear: nullableNumber })

const bikeSchema = z.object({
  /** The library size file the settings belong to. */
  path: z.string(),
  brand: z.string(),
  folder: z.string(),
  size: z.string(),
  configurationId: z.string(),
  chips: z.record(z.string(), z.string()),
  plottedCog: nullableNumber,
  comOverride: nullableNumber,
  rateOverrides: perEnd,
  pressureOverrides: perEnd,
})

const riderSchema = z.object({
  linkTravel: z.boolean(),
  rearSag: z.number().finite(),
  frontSag: z.number().finite(),
  riderWeight: z.number().finite(),
  rearBias: z.number().finite(),
  /** Optional: sessions saved before it existed still parse. */
  showVirtualPivot: z.boolean().optional(),
})

const savedSchema = z.object({
  version: z.literal(1),
  bike: bikeSchema.nullable(),
  rider: riderSchema,
})

export type SavedBike = z.infer<typeof bikeSchema>
export type SavedRider = z.infer<typeof riderSchema>
export type SavedSession = z.infer<typeof savedSchema>

/** What the app restores per bike once the saved library bike loads. */
export type BikeRestore = Pick<
  SavedBike,
  'configurationId' | 'chips' | 'plottedCog' | 'comOverride' | 'rateOverrides' | 'pressureOverrides'
>

/** The browser's localStorage, or null where it's missing or blocked. */
export function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** The saved session, or null when there's none or it doesn't parse. */
export function readSession(storage: Storage | null): SavedSession | null {
  try {
    const raw = storage?.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = savedSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/**
 * The session to save for `state`. The bike part is the current library bike;
 * on a bike opened from a file (or before any loads) the `previous` one stays.
 */
export function sessionFrom(state: AppState, previous: SavedSession | null): SavedSession {
  const { selection, configurationId, workingCopy } = state
  const bike =
    selection?.source === 'library' && configurationId && workingCopy
      ? {
          path: selection.path,
          brand: selection.brand,
          folder: selection.folder,
          size: selection.size,
          configurationId,
          chips: workingCopy.chips,
          plottedCog: state.plottedCog,
          comOverride: state.comOverride,
          rateOverrides: state.rateOverrides,
          pressureOverrides: state.pressureOverrides,
        }
      : (previous?.bike ?? null)
  return {
    version: 1,
    bike,
    rider: {
      linkTravel: state.linkTravel,
      rearSag: state.rearSag,
      frontSag: state.frontSag,
      riderWeight: state.riderWeight,
      rearBias: state.rearBias,
      showVirtualPivot: state.showVirtualPivot,
    },
  }
}

/** Saves the session; a full or blocked storage is ignored. */
export function writeSession(storage: Storage | null, session: SavedSession): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(session))
  } catch {
    // Nothing to do: the app works without it.
  }
}

/** The library request to open on: the saved bike's, else `fallback`. */
export function savedRequest(
  session: SavedSession | null,
  fallback: LibraryRequest,
): LibraryRequest {
  const bike = session?.bike
  return bike ? { brand: bike.brand, folder: bike.folder, size: bike.size } : fallback
}

/** The per-bike settings to restore when `path` loads, or null for another bike. */
export function savedRestore(session: SavedSession | null, path: string): BikeRestore | null {
  const bike = session?.bike
  if (!bike || bike.path !== path) return null
  const { configurationId, chips, plottedCog, comOverride } = bike
  return {
    configurationId,
    chips,
    plottedCog,
    comOverride,
    rateOverrides: bike.rateOverrides,
    pressureOverrides: bike.pressureOverrides,
  }
}
