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
import type { Geometry } from '../geometry/solve'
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
  loadError: string | null
}

export type AppAction =
  | { type: 'indexLoaded'; index: LibraryIndex }
  | { type: 'bikeLoaded'; selection: Selection; bike: BikeFile }
  | { type: 'loadFailed'; message: string }
  | { type: 'selectConfiguration'; id: string }
  | { type: 'edit'; action: WorkingCopyAction }
  | { type: 'reset' }

export const initialAppState: AppState = {
  index: null,
  selection: null,
  bike: null,
  configurationId: null,
  workingCopy: null,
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

function withConfiguration(state: AppState, id: string): AppState {
  const config = state.bike?.configurations.find((c) => c.id === id)
  if (!config) return state
  return { ...state, configurationId: id, workingCopy: initWorkingCopy(geometryOf(config)) }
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
      return state.configurationId ? withConfiguration(state, state.configurationId) : state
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
