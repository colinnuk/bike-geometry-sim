import {
  solve,
  type BikePoints,
  type Derived,
  type Geometry,
  type Rim,
  type SolveError,
} from '../geometry/solve'
import type { Suspension } from '../library/bikeSchema'
import {
  resolveChips,
  sweepSuspension,
  withChips,
  type ChipSelection,
  type Sweep,
} from '../suspension/kinematics'
import { clampToField, setField, type NumericField } from './fields'

export interface WorkingCopyState {
  /** The geometry being edited. */
  geometry: Geometry
  /** The rear linkage being edited; null for a hardtail or rigid bike. */
  suspension: Suspension | null
  /**
   * Per-bike session state, not part of Modified: the active position of every
   * chip (each chip's default unless chosen).
   */
  chips: ChipSelection
  /** `suspension` with the active chips' overrides applied: the linkage `sweep` sweeps. */
  linkage: Suspension | null
  /** The active combination's sweep; null when it doesn't assemble. */
  sweep: Sweep | null
  /** Sweeps memoised per chip combination of `suspension`; dropped when it changes. */
  sweeps: ReadonlyMap<string, Sweep | null>
  /** The most recent successful solve, kept while the geometry is invalid. */
  lastValid: { points: BikePoints; derived: Derived } | null
  /** The current solve error, if the geometry is invalid. */
  error: SolveError | null
}

export type WorkingCopyAction =
  | { type: 'setField'; field: NumericField; value: number }
  | { type: 'setRim'; wheel: 'front' | 'rear'; rim: Rim }

function withGeometry(state: WorkingCopyState, geometry: Geometry): WorkingCopyState {
  const result = solve(geometry)
  return result.ok
    ? {
        ...state,
        geometry,
        lastValid: { points: result.points, derived: result.derived },
        error: null,
      }
    : { ...state, geometry, error: result.error }
}

/**
 * Activates `chips` (resolved against the linkage, so a position that no longer
 * exists falls back to its chip's default), sweeping that combination unless
 * it's already in `state.sweeps`.
 */
export function withChipSelection(state: WorkingCopyState, chips: ChipSelection): WorkingCopyState {
  const { suspension } = state
  if (!suspension) return { ...state, chips: {}, linkage: null, sweep: null }
  const resolved = resolveChips(suspension, chips)
  const linkage = withChips(suspension, resolved)
  const key = JSON.stringify(resolved)
  let sweeps = state.sweeps
  if (!sweeps.has(key)) {
    const result = sweepSuspension(linkage)
    sweeps = new Map(sweeps).set(key, result.ok ? result.sweep : null)
  }
  return { ...state, chips: resolved, linkage, sweep: sweeps.get(key)!, sweeps }
}

export function initWorkingCopy(
  geometry: Geometry,
  suspension: Suspension | null = null,
  chips: ChipSelection = {},
): WorkingCopyState {
  const state: WorkingCopyState = {
    geometry,
    suspension,
    chips: {},
    linkage: null,
    sweep: null,
    sweeps: new Map(),
    lastValid: null,
    error: null,
  }
  return withGeometry(withChipSelection(state, chips), geometry)
}

export function workingCopyReducer(
  state: WorkingCopyState,
  action: WorkingCopyAction,
): WorkingCopyState {
  const { geometry } = state
  switch (action.type) {
    case 'setField':
      return withGeometry(
        state,
        setField(geometry, action.field, clampToField(action.field, action.value)),
      )
    case 'setRim': {
      const wheel = { ...geometry.wheels[action.wheel], rim: action.rim }
      return withGeometry(state, {
        ...geometry,
        wheels: { ...geometry.wheels, [action.wheel]: wheel },
      })
    }
  }
}
