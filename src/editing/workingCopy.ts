import {
  solve,
  type BikePoints,
  type Derived,
  type Geometry,
  type Point,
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
import { airTravelLimit, type SpringSpec } from '../suspension/springs'
import {
  clampToConfig,
  clampToField,
  FIELDS,
  getField,
  setField,
  type FieldConfig,
  type NumericField,
} from './fields'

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
  /** The most recent successful solve and its geometry, kept while the geometry is invalid. */
  lastValid: { geometry: Geometry; points: BikePoints; derived: Derived } | null
  /** The current solve error, if the geometry is invalid. */
  error: SolveError | null
  /**
   * Why the edited `suspension` doesn't sweep, if it doesn't. `linkage`,
   * `sweep` and `sweeps` then stay at their last valid values.
   */
  linkageError: LinkageError | null
}

export type ShockField = 'eyeToEye' | 'stroke'

/** The edit or chip that broke the linkage. */
export type LinkageCause =
  | { kind: 'point'; point: string }
  | { kind: 'shock'; field: ShockField }
  | { kind: 'chip'; chip: string }

export interface LinkageError {
  /** Null when no edit or chip is to blame (a library linkage that doesn't sweep). */
  cause: LinkageCause | null
  /** Names the cause, then says what failed. */
  message: string
}

export type WorkingCopyAction =
  | { type: 'setField'; field: NumericField; value: number }
  | { type: 'setRim'; wheel: 'front' | 'rear'; rim: Rim }
  | { type: 'setChainring'; teeth: number }
  /** In any order; kept as unique teeth in range, ascending. Ignored when none are valid. */
  | { type: 'setCogs'; cogs: number[] }
  /** Moves a suspension point, in reference coordinates (top-out, default chips). */
  | { type: 'setPoint'; point: string; axis: 'x' | 'y'; value: number }
  /** Both axes at once, as one re-sweep: a canvas drag. */
  | { type: 'movePoint'; point: string; to: Point }
  | { type: 'setShock'; field: ShockField; value: number }
  /** The shock's or the fork's spring; spacers are kept whole and within the maximum. */
  | { type: 'setSpring'; end: 'shock' | 'fork'; spring: SpringSpec }

/**
 * Editable tooth counts. Chainrings are edited in even sizes only; a bike file
 * may still carry an odd one, which stays until the chainring is edited.
 */
export const CHAINRING_RANGE = { min: 20, max: 60, step: 2 } as const
export const COG_RANGE = { min: 9, max: 60 } as const

/** Editable shock sizes (mm). */
export const SHOCK_FIELDS: Record<ShockField, FieldConfig> = {
  eyeToEye: { label: 'Eye to eye', min: 120, max: 320, step: 0.5, unit: 'mm' },
  stroke: { label: 'Stroke', min: 15, max: 100, step: 0.5, unit: 'mm' },
}

/** How far (mm) from the BB a point may be placed, on either axis. */
export const POINT_LIMIT = 2500

const teethIn = (range: { min: number; max: number }, teeth: number) =>
  Math.min(range.max, Math.max(range.min, Math.round(teeth)))

function withGeometry(state: WorkingCopyState, geometry: Geometry): WorkingCopyState {
  const result = solve(geometry)
  return result.ok
    ? {
        ...state,
        geometry,
        lastValid: { geometry, points: result.points, derived: result.derived },
        error: null,
      }
    : { ...state, geometry, error: result.error }
}

/**
 * The field's value clamped to its range and, when the geometry solves now,
 * pulled back from `value` to the furthest step that still solves: an edit
 * that would put the front tyre into the frame stops where the tyre clears.
 * The solvable values are taken to run unbroken from the current one.
 */
function clampToSolvable(geometry: Geometry, field: NumericField, value: number): number {
  const target = clampToField(field, value)
  if (solve(setField(geometry, field, target)).ok) return target
  if (!solve(geometry).ok) return target
  const current = getField(geometry, field)
  const { step } = FIELDS[field]
  // Bisect on whole steps from the current value: `good` solves, `bad` doesn't.
  const at = (steps: number) =>
    steps === 0 ? current : clampToField(field, current + steps * step)
  let good = 0
  let bad = Math.round((target - current) / step)
  while (Math.abs(bad - good) > 1) {
    const mid = Math.trunc((good + bad) / 2)
    if (solve(setField(geometry, field, at(mid))).ok) good = mid
    else bad = mid
  }
  return at(good)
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

/** Replaces the shock spring. It doesn't move the linkage, so the sweeps are kept. */
function withShockSpring(state: WorkingCopyState, spring: SpringSpec): WorkingCopyState {
  const { suspension, linkage } = state
  if (!suspension) return state
  return {
    ...state,
    suspension: { ...suspension, shock: { ...suspension.shock, spring } },
    linkage: linkage && { ...linkage, shock: { ...linkage.shock, spring } },
  }
}

function describeCause(state: WorkingCopyState, cause: LinkageCause): string {
  switch (cause.kind) {
    case 'point':
      return `Point "${cause.point}"`
    case 'shock':
      return SHOCK_FIELDS[cause.field].label
    case 'chip': {
      const chip = state.suspension?.chips?.find((c) => c.id === cause.chip)
      return `Chip "${chip?.label ?? cause.chip}"`
    }
  }
}

/**
 * Whether the chips are locked: a pivot or shock edit has broken the linkage,
 * so a chip change couldn't be swept or blamed until that edit is fixed.
 */
export function chipsLocked(state: WorkingCopyState): boolean {
  const kind = state.linkageError?.cause?.kind
  return kind === 'point' || kind === 'shock'
}

/**
 * Activates `chips` (resolved against the linkage, so a position that no longer
 * exists falls back to its chip's default), sweeping that combination unless
 * it's already in `state.sweeps`. When the active combination doesn't sweep,
 * the last valid linkage, sweep and overlays stay, and the error blames `cause`.
 * Ignored while the chips are locked.
 */
export function withChipSelection(
  state: WorkingCopyState,
  chips: ChipSelection,
  cause?: LinkageCause,
): WorkingCopyState {
  if (chipsLocked(state)) return state
  // While the linkage is broken, `sweeps` holds the last valid overlays, not this linkage's memo.
  return activate(state, chips, state.linkageError ? new Map() : state.sweeps, cause)
}

/**
 * Replaces the file-backed linkage and re-assembles it at eyeToEye from the
 * edited reference points, blaming `cause` when it doesn't sweep.
 */
function withSuspension(
  state: WorkingCopyState,
  suspension: Suspension,
  cause: LinkageCause,
): WorkingCopyState {
  return activate({ ...state, suspension }, state.chips, new Map(), cause)
}

/** `withChipSelection`, starting from `memo`: the sweeps already known for `state.suspension`. */
function activate(
  state: WorkingCopyState,
  chips: ChipSelection,
  memo: ReadonlyMap<string, Sweep | null>,
  cause?: LinkageCause,
): WorkingCopyState {
  const { suspension } = state
  if (!suspension) {
    return { ...state, chips: {}, linkage: null, sweep: null, linkageError: null }
  }
  const resolved = resolveChips(suspension, chips)
  const linkage = withChips(suspension, resolved)
  const key = JSON.stringify(resolved)
  // At or below the cap every combination is swept, for the overlays.
  const wanted =
    chipCombinationCount(suspension) <= CHIP_CAP ? chipCombinations(suspension) : [resolved]
  let sweeps = memo
  for (const combination of wanted) {
    const id = JSON.stringify(combination)
    if (sweeps.has(id)) continue
    const result = sweepSuspension(withChips(suspension, combination))
    sweeps = new Map(sweeps).set(id, result.ok ? result.sweep : null)
  }
  const sweep = sweeps.get(key)!
  if (sweep) return { ...state, chips: resolved, linkage, sweep, sweeps, linkageError: null }
  // Only failures re-sweep, to recover the error the memo doesn't keep.
  const result = sweepSuspension(linkage)
  const message = result.ok ? 'Linkage does not sweep' : result.error.message
  const prefix = cause ? `${describeCause(state, cause)}: ` : ''
  return {
    ...state,
    chips: resolved,
    linkageError: { cause: cause ?? null, message: prefix + message },
  }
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
    linkageError: null,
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
        setField(geometry, action.field, clampToSolvable(geometry, action.field, action.value)),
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
      const { step } = CHAINRING_RANGE
      return withDrivetrain(state, {
        ...drivetrain,
        chainring: teethIn(CHAINRING_RANGE, Math.round(action.teeth / step) * step),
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
    case 'setPoint':
    case 'movePoint': {
      const { suspension } = state
      const point = suspension?.points[action.point]
      if (!point) return state
      const to = action.type === 'setPoint' ? { ...point, [action.axis]: action.value } : action.to
      if (!Number.isFinite(to.x) || !Number.isFinite(to.y)) return state
      const limit = (value: number) => Math.min(POINT_LIMIT, Math.max(-POINT_LIMIT, value))
      return withSuspension(
        state,
        {
          ...suspension,
          points: {
            ...suspension.points,
            [action.point]: { ...point, x: limit(to.x), y: limit(to.y) },
          },
        },
        { kind: 'point', point: action.point },
      )
    }
    case 'setShock': {
      const { suspension } = state
      if (!suspension || !Number.isFinite(action.value)) return state
      const config = SHOCK_FIELDS[action.field]
      let value = clampToConfig(config, action.value)
      const { spring } = suspension.shock
      if (action.field === 'stroke' && spring?.type === 'air') {
        // The last step short of squeezing the air chamber to nothing.
        const limit = Math.ceil(airTravelLimit(spring) / config.step - 1) * config.step
        value = Math.max(config.min, Math.min(value, limit))
      }
      return withSuspension(
        state,
        { ...suspension, shock: { ...suspension.shock, [action.field]: value } },
        { kind: 'shock', field: action.field },
      )
    }
    case 'setSpring': {
      const spring: SpringSpec =
        action.spring.type === 'air'
          ? {
              ...action.spring,
              spacers: Math.min(
                action.spring.maxSpacers,
                Math.max(0, Math.round(action.spring.spacers) || 0),
              ),
            }
          : action.spring
      if (action.end === 'shock') return withShockSpring(state, spring)
      if (geometry.fork.travel === undefined) return state
      return withGeometry(state, { ...geometry, fork: { ...geometry.fork, spring } })
    }
  }
}
