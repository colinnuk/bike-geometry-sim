import type { Derived } from '../geometry/solve.ts'
import type { BikeConfiguration } from './bikeSchema.ts'

type Published = NonNullable<BikeConfiguration['published']>
export type PublishedField = keyof Published

/** Allowed difference between a `published` value and the solver: mm for lengths, degrees for angles. */
export const TOLERANCES = { length: 5, angle: 0.2 }

// Every field in the v1 `published` block is a length; angle tolerance is
// here for angle fields added in a later version.
const FIELD_TOLERANCE: Record<PublishedField, number> = {
  wheelbase: TOLERANCES.length,
  trail: TOLERANCES.length,
  bbHeight: TOLERANCES.length,
  effectiveTopTube: TOLERANCES.length,
  frontCentre: TOLERANCES.length,
}

export interface PublishedMismatch {
  field: PublishedField
  published: number
  solved: number
  tolerance: number
}

/** The `published` values that differ from the solver's output by more than the tolerance. */
export function crossCheck(
  published: Published | undefined,
  derived: Derived,
): PublishedMismatch[] {
  if (!published) return []
  const mismatches: PublishedMismatch[] = []
  for (const field of Object.keys(FIELD_TOLERANCE) as PublishedField[]) {
    const value = published[field]
    if (value === undefined) continue
    const tolerance = FIELD_TOLERANCE[field]
    if (Math.abs(value - derived[field]) > tolerance) {
      mismatches.push({ field, published: value, solved: derived[field], tolerance })
    }
  }
  return mismatches
}
