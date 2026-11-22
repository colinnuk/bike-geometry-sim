/**
 * App state: the library selection, the loaded bike file and the working copy
 * of the selected configuration. Library data is never mutated; edits only
 * replace the working copy.
 */
import { useCallback, useEffect, useReducer, useRef } from 'react'
import {
  initWorkingCopy,
  workingCopyReducer,
  type WorkingCopyAction,
  type WorkingCopyState,
} from '../editing/workingCopy'
import { solve, type BikePoints, type Derived, type Geometry } from '../geometry/solve'
import type { BikeConfiguration, BikeFile } from '../library/bikeSchema'
import type { LibraryIndex } from '../library/buildLibrary'
import { loadBike, loadIndex } from '../library/loadLibrary'
import {
  INITIAL_SELECTION,
  resolveSelection,
  type Selection,
  type SelectionRequest,
} from '../library/selection'

export interface AppState {
  index: LibraryIndex | null
  /** The loaded size file's selection; only changes once a file loads. */
  selection: Selection | null
  bike: BikeFile | null
  configurationId: string | null
  workingCopy: WorkingCopyState | null
  /**
   * Per-bike session state: fork compression in mm (0 = top-out). Not part of
   * Modified; zeroed when a bike or configuration loads, kept by Reset.
   */
  frontTravel: number
  loadError: string | null
}

export type AppAction =
  | { type: 'indexLoaded'; index: LibraryIndex }
  | { type: 'bikeLoaded'; selection: Selection; bike: BikeFile }
  | { type: 'loadFailed'; message: string }
  | { type: 'selectConfiguration'; id: string }
  | { type: 'edit'; action: WorkingCopyAction }
  | { type: 'reset' }
  | { type: 'setFrontTravel'; value: number }

export const initialAppState: AppState = {
  index: null,
  selection: null,
  bike: null,
  configurationId: null,
  workingCopy: null,
  frontTravel: 0,
  loadError: null,
}

function geometryOf({ frame, fork, wheels }: BikeConfiguration): Geometry {
  return { frame, fork, wheels }
}

export function selectedConfiguration(state: AppState): BikeConfiguration | null {
  return state.bike?.configurations.find((c) => c.id === state.configurationId) ?? null
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  return [...keys].every((key) =>
    deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
  )
}

/** Whether the working copy differs from the selected library configuration. */
export function isModified(state: AppState): boolean {
  const config = selectedConfiguration(state)
  if (!config || !state.workingCopy) return false
  return !deepEqual(state.workingCopy.geometry, geometryOf(config))
}

/** The working copy's fork travel in mm, or null for a rigid fork. */
export function forkTravel(state: AppState): number | null {
  return state.workingCopy?.geometry.fork.travel ?? null
}

function clampFrontTravel(value: number, travel: number | undefined): number {
  return Math.min(travel ?? 0, Math.max(0, value))
}

function withConfiguration(state: AppState, id: string, frontTravel = 0): AppState {
  const config = state.bike?.configurations.find((c) => c.id === id)
  if (!config) return state
  return {
    ...state,
    configurationId: id,
    workingCopy: initWorkingCopy(geometryOf(config)),
    frontTravel: clampFrontTravel(frontTravel, config.fork.travel),
  }
}

export interface Pose {
  points: BikePoints
  derived: Derived
}

function poseAt(geometry: Geometry, forkCompression: number): Pose | null {
  const result = solve(geometry, { forkCompression })
  return result.ok ? { points: result.points, derived: result.derived } : null
}

/** The bike at the current front travel; the last valid solve while the geometry is invalid. */
export function livePose(workingCopy: WorkingCopyState, frontTravel: number): Pose | null {
  if (workingCopy.error) return workingCopy.lastValid
  return poseAt(workingCopy.geometry, frontTravel) ?? workingCopy.lastValid
}

/**
 * Every pose the travel controls can reach: top-out and the fork fully
 * compressed. The viewport fits all of them, so moving a slider never refits.
 */
export function travelEnvelope(workingCopy: WorkingCopyState): BikePoints[] {
  if (workingCopy.error) return workingCopy.lastValid ? [workingCopy.lastValid.points] : []
  const travel = workingCopy.geometry.fork.travel
  return (travel ? [0, travel] : [0]).flatMap((t) => poseAt(workingCopy.geometry, t)?.points ?? [])
}

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'indexLoaded':
      return { ...state, index: action.index }
    case 'bikeLoaded':
      return withConfiguration(
        { ...state, selection: action.selection, bike: action.bike, loadError: null },
        action.bike.defaultConfiguration,
      )
    case 'loadFailed':
      return { ...state, loadError: action.message }
    case 'selectConfiguration':
      return withConfiguration(state, action.id)
    case 'edit':
      return state.workingCopy
        ? { ...state, workingCopy: workingCopyReducer(state.workingCopy, action.action) }
        : state
    case 'reset':
      return state.configurationId
        ? withConfiguration(state, state.configurationId, state.frontTravel)
        : state
    case 'setFrontTravel':
      return {
        ...state,
        frontTravel: clampFrontTravel(action.value, forkTravel(state) ?? undefined),
      }
  }
}

/** App state plus library loading: the index on mount, then size files on selection. */
export function useAppState() {
  const [state, dispatch] = useReducer(appReducer, initialAppState)
  // Only the latest request may update state, so a slow, stale load can't win.
  const latestRequest = useRef(0)

  const loadSelection = useCallback(async (index: LibraryIndex, request: SelectionRequest) => {
    const id = ++latestRequest.current
    const selection = resolveSelection(index, request)
    if (!selection) {
      dispatch({ type: 'loadFailed', message: 'The bike library is empty.' })
      return
    }
    const loaded = await loadBike(selection.path)
    if (id !== latestRequest.current) return
    dispatch(
      loaded.ok
        ? { type: 'bikeLoaded', selection, bike: loaded.value }
        : { type: 'loadFailed', message: loaded.message },
    )
  }, [])

  useEffect(() => {
    let cancelled = false
    void loadIndex().then((loaded) => {
      if (cancelled) return
      if (!loaded.ok) {
        dispatch({ type: 'loadFailed', message: loaded.message })
        return
      }
      dispatch({ type: 'indexLoaded', index: loaded.value })
      void loadSelection(loaded.value, INITIAL_SELECTION)
    })
    return () => {
      cancelled = true
    }
  }, [loadSelection])

  const select = useCallback(
    (request: SelectionRequest) => {
      if (state.index) void loadSelection(state.index, request)
    },
    [state.index, loadSelection],
  )

  return { state, dispatch, select }
}
