import {
  solve,
  type BikePoints,
  type Derived,
  type Geometry,
  type Rim,
  type SolveError,
} from '../geometry/solve'
import type { Suspension } from '../library/bikeSchema'
import { sweepSuspension, type Sweep } from '../suspension/kinematics'
import { clampToField, setField, type NumericField } from './fields'

export interface WorkingCopyState {
  /** The geometry being edited. */
  geometry: Geometry
  /** The rear linkage being edited; null for a hardtail or rigid bike. */
  suspension: Suspension | null
  /** The linkage's sweep, recomputed only when `suspension` changes; null when it doesn't assemble. */
  sweep: Sweep | null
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

function sweepOf(suspension: Suspension | null): Sweep | null {
  if (!suspension) return null
  const result = sweepSuspension(suspension)
  return result.ok ? result.sweep : null
}

export function initWorkingCopy(
  geometry: Geometry,
  suspension: Suspension | null = null,
): WorkingCopyState {
  return withGeometry(
    { geometry, suspension, sweep: sweepOf(suspension), lastValid: null, error: null },
    geometry,
  )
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
