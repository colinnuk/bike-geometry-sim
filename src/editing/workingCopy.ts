import { useReducer } from 'react'
import {
  solve,
  type BikePoints,
  type Derived,
  type Geometry,
  type Rim,
  type SolveError,
} from '../geometry/solve'
import { clampToField, setField, type NumericField } from './fields'

export interface WorkingCopyState {
  /** The geometry being edited. */
  geometry: Geometry
  /** The most recent successful solve, kept while the geometry is invalid. */
  lastValid: { points: BikePoints; derived: Derived } | null
  /** The current solve error, if the geometry is invalid. */
  error: SolveError | null
}

export type WorkingCopyAction =
  | { type: 'setField'; field: NumericField; value: number }
  | { type: 'setRim'; wheel: 'front' | 'rear'; rim: Rim }

function withGeometry(state: WorkingCopyState | null, geometry: Geometry): WorkingCopyState {
  const result = solve(geometry)
  return result.ok
    ? { geometry, lastValid: { points: result.points, derived: result.derived }, error: null }
    : { geometry, lastValid: state?.lastValid ?? null, error: result.error }
}

export function initWorkingCopy(geometry: Geometry): WorkingCopyState {
  return withGeometry(null, geometry)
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

export function useWorkingCopy(initial: Geometry) {
  return useReducer(workingCopyReducer, initial, initWorkingCopy)
}
