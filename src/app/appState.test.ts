import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { initWorkingCopy, workingCopyReducer } from '../editing/workingCopy'
import type { BikeFile } from '../library/bikeSchema'
import { GENERIC_TRAIL, GENERIC_TRAIL_SUSPENSION } from '../test/genericTrail'
import { LIBRARY, stubLibrary } from '../test/library'
import {
  appReducer,
  initialAppState,
  isModified,
  livePose,
  pedalling,
  travelEnvelope,
  useAppState,
  type AppState,
} from './appState'

const TRAIL = LIBRARY['generic/trail/M.json'] as BikeFile
const RIDGE_L = LIBRARY['acme/ridge-2025/L.json'] as BikeFile

/** The library trail bike, loaded as the library would load it. */
const TRAIL_LOADED = {
  type: 'bikeLoaded',
  selection: {
    source: 'library',
    brand: 'Generic',
    folder: 'generic/trail',
    size: 'M',
    path: 'generic/trail/M.json',
  },
  bike: TRAIL,
} as const

function onLibraryTrail(state: AppState = initialAppState): AppState {
  return appReducer(state, TRAIL_LOADED)
}

describe('loaded bikes', () => {
  it('adding one lists it and selects it on its default configuration', () => {
    const state = appReducer(onLibraryTrail(), { type: 'loadedBikeAdded', bike: RIDGE_L })

    expect(state.loaded.map((entry) => entry.bike)).toEqual([RIDGE_L])
    expect(state.selection).toEqual({ source: 'loaded', key: state.loaded[0]!.key })
    expect(state.bike).toBe(RIDGE_L)
    expect(state.configurationId).toBe('low')
    expect(state.workingCopy?.geometry.frame.reach).toBe(495)
  })

  it('adding one with the same brand, model, year and size replaces it', () => {
    const edited = { ...RIDGE_L, source: { url: null, notes: 'edited' } }
    let state = appReducer(onLibraryTrail(), { type: 'loadedBikeAdded', bike: RIDGE_L })
    state = appReducer(state, { type: 'loadedBikeAdded', bike: TRAIL })
    state = appReducer(state, { type: 'loadedBikeAdded', bike: edited })

    expect(state.loaded.map((entry) => entry.bike)).toEqual([edited, TRAIL])
    expect(state.bike).toBe(edited)
  })

  it('a different size of the same model is a second entry', () => {
    const small = LIBRARY['acme/ridge-2025/S.json'] as BikeFile
    let state = appReducer(onLibraryTrail(), { type: 'loadedBikeAdded', bike: RIDGE_L })
    state = appReducer(state, { type: 'loadedBikeAdded', bike: small })

    expect(state.loaded).toHaveLength(2)
  })

  it('resets per-bike session state and keeps rider state, as a library load does', () => {
    let state = onLibraryTrail()
    for (const action of [
      { type: 'setRearStroke', value: 20 },
      { type: 'setChip', chip: 'shockMount', position: 'low' },
      { type: 'setComOverride', value: 1000 },
      { type: 'setRateOverride', end: 'front', value: 55 },
      { type: 'setRearSag', value: 25 },
      { type: 'setRiderWeight', value: 90 },
      { type: 'setLinkTravel', value: false },
    ] as const) {
      state = appReducer(state, action)
    }

    state = appReducer(state, { type: 'loadedBikeAdded', bike: TRAIL })

    expect(state.rearStroke).toBe(0)
    expect(state.frontTravel).toBe(0)
    expect(state.workingCopy?.chips).toEqual({ shockMount: 'high' })
    expect(state.comOverride).toBeNull()
    expect(state.rateOverrides).toEqual({ front: null, rear: null })
    expect(state.rearSag).toBe(25)
    expect(state.riderWeight).toBe(90)
    expect(state.linkTravel).toBe(false)
  })

  it('selecting a loaded bike switches to it from memory', () => {
    let state = appReducer(onLibraryTrail(), { type: 'loadedBikeAdded', bike: RIDGE_L })
    const key = state.loaded[0]!.key
    state = onLibraryTrail(state)
    expect(state.selection?.source).toBe('library')

    state = appReducer(state, { type: 'selectLoaded', key })

    expect(state.selection).toEqual({ source: 'loaded', key })
    expect(state.bike).toBe(RIDGE_L)
    expect(state.loaded).toHaveLength(1)
  })

  it('Reset on a loaded bike returns to the loaded snapshot', () => {
    let state = appReducer(onLibraryTrail(), { type: 'loadedBikeAdded', bike: RIDGE_L })
    state = appReducer(state, {
      type: 'edit',
      action: { type: 'setField', field: 'reach', value: 520 },
    })
    expect(isModified(state)).toBe(true)

    state = appReducer(state, { type: 'reset' })

    expect(isModified(state)).toBe(false)
    expect(state.workingCopy?.geometry.frame.reach).toBe(495)
  })
})

describe('useAppState with loaded bikes', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function loadedHook() {
    const fetchMock = stubLibrary()
    const hook = renderHook(() => useAppState())
    await waitFor(() => expect(hook.result.current.state.bike).not.toBeNull())
    return { ...hook, fetchMock }
  }

  it('selecting a loaded bike doesn’t fetch', async () => {
    const { result, fetchMock } = await loadedHook()
    act(() => result.current.addLoaded(RIDGE_L))
    const key = result.current.state.loaded[0]!.key
    act(() => result.current.select({ brand: 'Generic', folder: 'generic/xc' }))
    await waitFor(() => expect(result.current.state.bike?.model).toBe('XC'))
    const calls = fetchMock.mock.calls.length

    act(() => result.current.select({ source: 'loaded', key }))

    await waitFor(() => expect(result.current.state.bike).toBe(RIDGE_L))
    expect(fetchMock.mock.calls.length).toBe(calls)
  })

  it('a slow library fetch in flight can’t override a later loaded bike', async () => {
    const { result, fetchMock } = await loadedHook()
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const serve = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input) => {
      await gate
      return serve(input)
    })

    act(() => result.current.select({ brand: 'Generic', folder: 'generic/xc' }))
    act(() => result.current.addLoaded(RIDGE_L))
    expect(result.current.state.bike).toBe(RIDGE_L)
    await act(async () => {
      release()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })

    expect(result.current.state.bike).toBe(RIDGE_L)
  })
})

describe('an invalid geometry edit', () => {
  /** The trail bike with a 29" front tyre on a fork only short enough for a 26" rim. */
  function brokenTrail() {
    const small = initWorkingCopy(
      {
        ...GENERIC_TRAIL,
        wheels: { ...GENERIC_TRAIL.wheels, front: { ...GENERIC_TRAIL.wheels.front, rim: '26' } },
      },
      GENERIC_TRAIL_SUSPENSION,
    )
    // Stops at the shortest axle-to-crown the 26" tyre clears.
    const short = workingCopyReducer(small, { type: 'setField', field: 'axleToCrown', value: 300 })
    expect(short.error).toBeNull()
    return {
      valid: short,
      broken: workingCopyReducer(short, { type: 'setRim', wheel: 'front', rim: '29' }),
    }
  }

  it('keeps the last valid drawing, linkage included, as a linkage error does', () => {
    const { valid, broken } = brokenTrail()
    expect(broken.error).not.toBeNull()

    const travel = { front: 0, rear: 30 }
    const pose = livePose(broken, travel)
    const last = livePose(valid, travel)
    expect(pose?.linkage).not.toBeNull()
    expect(pose?.linkage).toEqual(last?.linkage)
    expect(pose?.points).toEqual(last?.points)
    expect(pose?.rearWheelTravel).toBe(last?.rearWheelTravel)
  })

  it('keeps the travel envelope and the pedalling stance', () => {
    const { valid, broken } = brokenTrail()
    expect(travelEnvelope(broken)).toEqual(travelEnvelope(valid))
    expect(pedalling(broken, { front: 0, rear: 15 }, null)?.com).toEqual(
      pedalling(valid, { front: 0, rear: 15 }, null)?.com,
    )
  })
})
