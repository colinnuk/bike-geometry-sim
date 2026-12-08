import { describe, expect, it } from 'vitest'
import type { BikeFile } from '../library/bikeSchema'
import { LIBRARY } from '../test/library'
import { appReducer, initialAppState, withRider, type AppState } from './appState'
import {
  STORAGE_KEY,
  readSession,
  savedRequest,
  savedRestore,
  sessionFrom,
  writeSession,
} from './persistence'

const TRAIL = LIBRARY['generic/trail/M.json'] as BikeFile
const RIDGE_L = LIBRARY['acme/ridge-2025/L.json'] as BikeFile
const TRAIL_SELECTION = {
  source: 'library',
  brand: 'Generic',
  folder: 'generic/trail',
  size: 'M',
  path: 'generic/trail/M.json',
} as const

function onTrail(state: AppState = initialAppState): AppState {
  return appReducer(state, { type: 'bikeLoaded', selection: TRAIL_SELECTION, bike: TRAIL })
}

describe('session persistence', () => {
  it('round-trips the library bike, chips, overrides and rider settings', () => {
    let state = onTrail()
    state = appReducer(state, { type: 'setChip', chip: 'shockMount', position: 'low' })
    state = appReducer(state, { type: 'setRiderWeight', value: 92 })
    state = appReducer(state, { type: 'setPressureOverride', end: 'rear', value: 210 })
    writeSession(localStorage, sessionFrom(state, null))

    const saved = readSession(localStorage)
    expect(savedRequest(saved, {})).toEqual({
      brand: 'Generic',
      folder: 'generic/trail',
      size: 'M',
    })
    expect(savedRestore(saved, 'generic/ridge/M.json')).toBeNull()

    const restored = appReducer(withRider(initialAppState, saved!.rider), {
      type: 'bikeLoaded',
      selection: TRAIL_SELECTION,
      bike: TRAIL,
      restore: savedRestore(saved, TRAIL_SELECTION.path),
    })
    expect(restored.workingCopy?.chips).toEqual({ shockMount: 'low' })
    expect(restored.riderWeight).toBe(92)
    expect(restored.pressureOverrides).toEqual({ front: null, rear: 210 })
    expect(restored.rearStroke).toBe(0)
  })

  it('keeps the last library bike while a bike opened from a file is selected', () => {
    const onLibrary = onTrail()
    const previous = sessionFrom(onLibrary, null)
    const onFile = appReducer(appReducer(onLibrary, { type: 'loadedBikeAdded', bike: RIDGE_L }), {
      type: 'setRiderWeight',
      value: 70,
    })

    const session = sessionFrom(onFile, previous)
    expect(session.bike).toEqual(previous.bike)
    expect(session.rider.riderWeight).toBe(70)
  })

  it('falls back to the default configuration when the saved one is gone', () => {
    const state = appReducer(initialAppState, {
      type: 'bikeLoaded',
      selection: TRAIL_SELECTION,
      bike: TRAIL,
      restore: {
        configurationId: 'retired',
        chips: {},
        plottedCog: null,
        comOverride: null,
        rateOverrides: { front: null, rear: null },
        pressureOverrides: { front: null, rear: null },
      },
    })
    expect(state.configurationId).toBe(TRAIL.defaultConfiguration)
  })

  it('restores the virtual pivot toggle, off for a session saved before it existed', () => {
    const rider = { linkTravel: true, rearSag: 30, frontSag: 20, riderWeight: 80, rearBias: 60 }
    expect(withRider(initialAppState, { ...rider, showVirtualPivot: true }).showVirtualPivot).toBe(
      true,
    )
    expect(withRider({ ...initialAppState, showVirtualPivot: true }, rider).showVirtualPivot).toBe(
      false,
    )
    const saved = sessionFrom({ ...onTrail(), showVirtualPivot: true }, null)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
    expect(readSession(localStorage)?.rider.showVirtualPivot).toBe(true)
  })

  it('clamps restored rider settings to the slider ranges', () => {
    const state = withRider(initialAppState, {
      linkTravel: false,
      rearSag: 90,
      frontSag: 20,
      riderWeight: 1000,
      rearBias: 60,
    })
    expect(state).toMatchObject({ linkTravel: false, rearSag: 50, riderWeight: 200 })
  })

  it('ignores a missing, malformed or other-version session', () => {
    expect(readSession(localStorage)).toBeNull()
    localStorage.setItem(STORAGE_KEY, '{ not json')
    expect(readSession(localStorage)).toBeNull()
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...sessionFrom(onTrail(), null), version: 2 }),
    )
    expect(readSession(localStorage)).toBeNull()
    expect(readSession(null)).toBeNull()
  })
})
