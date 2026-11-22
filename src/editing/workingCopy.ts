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
  CHIP_CAP,
  chipCombinationCount,
  chipCombinationLabel,
  chipCombinations,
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
  | { type: 'setChainring'; teeth: number }
  /** In any order; kept as unique teeth in range, ascending. Ignored when none are valid. */
  | { type: 'setCogs'; cogs: number[] }

/** Editable tooth counts. */
export const CHAINRING_RANGE = { min: 20, max: 60 } as const
export const COG_RANGE = { min: 9, max: 60 } as const

const teethIn = (range: { min: number; max: number }, teeth: number) =>
  Math.min(range.max, Math.max(range.min, Math.round(teeth)))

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

/** Replaces the drivetrain. It doesn't move the linkage, so the sweeps are kept. */
function withDrivetrain(
  state: WorkingCopyState,
  drivetrain: Suspension['drivetrain'],
): WorkingCopyState {
  const { suspension, linkage } = state
  if (!suspension) return state
  return {
    ...state,
    suspension: { ...suspension, drivetrain },
    linkage: linkage && { ...linkage, drivetrain },
  }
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
  // At or below the cap every combination is swept, for the overlays.
  const wanted =
    chipCombinationCount(suspension) <= CHIP_CAP ? chipCombinations(suspension) : [resolved]
  let sweeps = state.sweeps
  for (const combination of wanted) {
    const id = JSON.stringify(combination)
    if (sweeps.has(id)) continue
    const result = sweepSuspension(withChips(suspension, combination))
    sweeps = new Map(sweeps).set(id, result.ok ? result.sweep : null)
  }
  return { ...state, chips: resolved, linkage, sweep: sweeps.get(key)!, sweeps }
}

/** One chip combination's sweep, for the chart and canvas overlays. */
export interface ChipOverlay {
  /** Names the combination by its chip positions. */
  label: string
  sweep: Sweep
  /** The combination the chips are set to. */
  active: boolean
}

/**
 * Every chip combination that assembles, in combination order, when the
 * linkage has chips and at most `CHIP_CAP` combinations. Empty without chips;
 * null above the cap, where only the active combination is swept.
 */
export function chipOverlays(state: WorkingCopyState): ChipOverlay[] | null {
  const { suspension } = state
  if (!suspension?.chips?.length) return []
  if (chipCombinationCount(suspension) > CHIP_CAP) return null
  const active = JSON.stringify(state.chips)
  return chipCombinations(suspension).flatMap((combination) => {
    const key = JSON.stringify(combination)
    const sweep = state.sweeps.get(key)
    return sweep
      ? [{ label: chipCombinationLabel(suspension, combination), sweep, active: key === active }]
      : []
  })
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
    case 'setChainring': {
      const drivetrain = state.suspension?.drivetrain
      if (!drivetrain || !Number.isFinite(action.teeth)) return state
      return withDrivetrain(state, {
        ...drivetrain,
        chainring: teethIn(CHAINRING_RANGE, action.teeth),
      })
    }
    case 'setCogs': {
      const drivetrain = state.suspension?.drivetrain
      const cogs = [
        ...new Set(action.cogs.filter(Number.isFinite).map((cog) => teethIn(COG_RANGE, cog))),
      ].sort((a, b) => a - b)
      if (!drivetrain || cogs.length === 0) return state
      return withDrivetrain(state, { ...drivetrain, cogs })
    }
  }
}
