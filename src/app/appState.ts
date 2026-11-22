/**
 * App state: the library selection, the loaded bike file and the working copy
 * of the selected configuration. Library data is never mutated; edits only
 * replace the working copy.
 */
import { useCallback, useEffect, useReducer, useRef } from 'react'
import {
  chipOverlays,
  initWorkingCopy,
  withChipSelection,
  workingCopyReducer,
  type WorkingCopyAction,
  type WorkingCopyState,
} from '../editing/workingCopy'
import { solve, type BikePoints, type Derived, type Geometry, type Point } from '../geometry/solve'
import type { LinkageDrawing } from '../drawing/draw'
import type { BikeConfiguration, BikeFile } from '../library/bikeSchema'
import type { LibraryIndex } from '../library/buildLibrary'
import { loadBike, loadIndex } from '../library/loadLibrary'
import {
  INITIAL_SELECTION,
  resolveSelection,
  type Selection,
  type SelectionRequest,
} from '../library/selection'
import {
  chainPath,
  chipMovedPoints,
  poseAtStroke,
  type ChipSelection,
  type GroundStance,
  type SuspensionSample,
  type Sweep,
} from '../suspension/kinematics'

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
  /** Per-bike session state, like `frontTravel`: rear shock stroke in mm (0 = top-out). */
  rearStroke: number
  /**
   * Per-bike session state, like `frontTravel`: the cogs (teeth) the per-cog
   * charts plot; null for the default. Read it through `plottedCogs`.
   */
  plottedCogs: number[] | null
  /** Per-bike session state, like `frontTravel`: the CoM height (mm) override; null for derived. */
  comOverride: number | null
  /**
   * Rider state, kept across bike switches: moving either travel slider sets
   * the other end to the same % of its wheel travel.
   */
  linkTravel: boolean
  /** Rider state: rear target sag, % of shock stroke. */
  rearSag: number
  /** Rider state: front target sag, % of fork travel. */
  frontSag: number
  loadError: string | null
}

export type AppAction =
  | { type: 'indexLoaded'; index: LibraryIndex }
  | { type: 'bikeLoaded'; selection: Selection; bike: BikeFile }
  | { type: 'loadFailed'; message: string }
  | { type: 'selectConfiguration'; id: string }
  | { type: 'edit'; action: WorkingCopyAction }
  | { type: 'reset' }
  /** Per-bike session state, kept by Reset: moves one chip to a position. */
  | { type: 'setChip'; chip: string; position: string }
  | { type: 'setFrontTravel'; value: number }
  | { type: 'setRearStroke'; value: number }
  /** Per-bike session state, kept by Reset: the cogs (teeth) the per-cog charts plot. */
  | { type: 'setPlottedCogs'; cogs: number[] }
  /** Per-bike session state, kept by Reset: the CoM height override (mm); null for derived. */
  | { type: 'setComOverride'; value: number | null }
  | { type: 'setLinkTravel'; value: boolean }
  | { type: 'setRearSag'; value: number }
  | { type: 'setFrontSag'; value: number }
  /** The "Sag" preset: every available end to its sag point. */
  | { type: 'goToSag' }
  /** Every available end to `value` (0–1) of its wheel travel, as the animation plays it. */
  | { type: 'setTravelFraction'; value: number }

export const initialAppState: AppState = {
  index: null,
  selection: null,
  bike: null,
  configurationId: null,
  workingCopy: null,
  frontTravel: 0,
  rearStroke: 0,
  plottedCogs: null,
  comOverride: null,
  linkTravel: true,
  rearSag: 30,
  frontSag: 20,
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
  return (
    !deepEqual(state.workingCopy.geometry, geometryOf(config)) ||
    !deepEqual(state.workingCopy.suspension, config.suspension ?? null)
  )
}

/** The working copy's fork travel in mm, or null for a rigid fork. */
export function forkTravel(state: AppState): number | null {
  return state.workingCopy?.geometry.fork.travel ?? null
}

function clampTravel(value: number, travel: number | undefined): number {
  return Math.min(travel ?? 0, Math.max(0, value))
}

/** Target sag range, in %, for both ends. */
export const SAG_RANGE = { min: 0, max: 50 } as const

function clampSag(value: number): number {
  return Math.min(SAG_RANGE.max, Math.max(SAG_RANGE.min, Math.round(value)))
}

function withConfiguration(
  state: AppState,
  id: string,
  travel: Travel = { front: 0, rear: 0 },
  chips: ChipSelection = {},
  cogs: number[] | null = null,
  comOverride: number | null = null,
): AppState {
  const config = state.bike?.configurations.find((c) => c.id === id)
  if (!config) return state
  return {
    ...state,
    configurationId: id,
    workingCopy: initWorkingCopy(geometryOf(config), config.suspension ?? null, chips),
    frontTravel: clampTravel(travel.front, config.fork.travel),
    rearStroke: clampTravel(travel.rear, config.suspension?.shock.stroke),
    plottedCogs: cogs,
    comOverride,
  }
}

const middleCog = (cogs: readonly number[]) => cogs[Math.floor(cogs.length / 2)]!

/** The smallest, middle and largest cogs. */
export function defaultPlottedCogs(cogs: readonly number[]): number[] {
  return [...new Set([cogs[0]!, middleCog(cogs), cogs.at(-1)!])]
}

/**
 * The cogs the per-cog charts plot, ascending: the `chosen` ones (the state's
 * `plottedCogs`) the cassette still has, or the default when it has none of them.
 */
export function plottedCogs(cogs: readonly number[], chosen: readonly number[] | null): number[] {
  if (cogs.length === 0) return []
  const kept = cogs.filter((cog) => chosen?.includes(cog))
  return kept.length > 0 ? kept : defaultPlottedCogs(cogs)
}

export interface Pose {
  points: BikePoints
  derived: Derived
  /** The rear linkage in the ground stance; null for a hardtail or rigid bike. */
  linkage: LinkageDrawing | null
  /** Rear wheel travel (mm) from top-out; null without a linkage. */
  rearWheelTravel: number | null
  /** Maps between the nominal frame and this pose's ground stance; null for the last-valid fallback. */
  stance: { toStance: (p: Point) => Point; fromStance: (p: Point) => Point } | null
}

/** Rear shock stroke and fork compression, in mm from top-out. */
export interface Travel {
  front: number
  rear: number
}

/**
 * Solves the linkage at the rear stroke, then the stance with that rear-axle
 * position. The chain is drawn on `cog` (teeth), by default the cassette's middle cog.
 */
function poseAt(workingCopy: WorkingCopyState, travel: Travel, cog?: number): Pose | null {
  // The linkage with the active chips applied, so the pose matches the sweep.
  const { geometry, linkage: suspension, sweep } = workingCopy
  if (!suspension || !sweep) {
    const result = solve(geometry, { forkCompression: travel.front })
    return result.ok
      ? {
          points: result.points,
          derived: result.derived,
          linkage: null,
          rearWheelTravel: null,
          stance: result,
        }
      : null
  }
  const rear = poseAtStroke(suspension, sweep, travel.rear)
  if (!rear.ok) return null
  const { pose } = rear
  const result = solve(geometry, { rearAxle: pose.rearAxle, forkCompression: travel.front })
  if (!result.ok) return null
  const at = (point: string) => result.toStance(pose.points[point]!)
  const pivots = Object.keys(suspension.points).filter(
    (point) =>
      suspension.bodies.filter((b) => b.points.includes(point)).length >= 2 ||
      point === suspension.shock.bodyEye ||
      point === suspension.shock.shaftEye,
  )
  const moved = new Set(chipMovedPoints(suspension))
  // Paths are frame-relative, so they follow the frame's current stance.
  const axlePath = (swept: Sweep) => swept.samples.map((sample) => result.toStance(sample.rearAxle))
  return {
    points: result.points,
    derived: result.derived,
    linkage: {
      bodies: suspension.bodies.map((b) => b.points.map(at)),
      pivots: pivots.filter((point) => !moved.has(point)).map(at),
      chipPivots: pivots.filter((point) => moved.has(point)).map(at),
      shock: [at(suspension.shock.bodyEye), at(suspension.shock.shaftEye)],
      axlePath: axlePath(sweep),
      ghostAxlePaths: (chipOverlays(workingCopy) ?? [])
        .filter((overlay) => !overlay.active)
        .map((overlay) => axlePath(overlay.sweep)),
      chain: chainPath(suspension, pose, cog ?? middleCog(suspension.drivetrain.cogs)).map(
        result.toStance,
      ),
    },
    rearWheelTravel: pose.wheelTravel,
    stance: result,
  }
}

/**
 * The bike at the current travel, with the chain on `cog`; the last valid
 * solve while the geometry is invalid.
 */
export function livePose(workingCopy: WorkingCopyState, travel: Travel, cog?: number): Pose | null {
  const fallback = workingCopy.lastValid && {
    ...workingCopy.lastValid,
    linkage: null,
    rearWheelTravel: null,
    stance: null,
  }
  if (workingCopy.error) return fallback
  return poseAt(workingCopy, travel, cog) ?? fallback
}

/**
 * Whether the canvas can drag pivots: the rear at top-out and every chip at
 * its default, so the drawn linkage is the reference linkage the edits move.
 */
export function canDragPivots(state: AppState): boolean {
  const { workingCopy, rearStroke } = state
  if (!workingCopy?.suspension || rearStroke !== 0) return false
  return (workingCopy.suspension.chips ?? []).every(
    (chip) => (workingCopy.chips[chip.id] ?? chip.default) === chip.default,
  )
}

/** The rear shock's stroke and total wheel travel (mm), or null without a working linkage. */
export function rearTravel(
  workingCopy: WorkingCopyState | null,
): { stroke: number; wheelTravel: number } | null {
  const last = workingCopy?.sweep?.samples.at(-1)
  if (!workingCopy?.linkage || !last) return null
  return { stroke: workingCopy.linkage.shock.stroke, wheelTravel: last.wheelTravel }
}

/**
 * Every pose the travel controls can reach: top-out, both ends fully
 * compressed, and each end compressed on its own, plus every swept chip
 * combination's axle path at those poses. The viewport fits all of them, so
 * moving a slider never refits.
 */
export function travelEnvelope(workingCopy: WorkingCopyState): {
  poses: BikePoints[]
  traces: Point[][]
} {
  if (workingCopy.error) {
    return { poses: workingCopy.lastValid ? [workingCopy.lastValid.points] : [], traces: [] }
  }
  const fronts = [0, workingCopy.geometry.fork.travel ?? 0]
  const rears = [0, rearTravel(workingCopy)?.stroke ?? 0]
  const poses = fronts.flatMap((front) =>
    rears.flatMap((rear) => poseAt(workingCopy, { front, rear }) ?? []),
  )
  return {
    poses: poses.map((pose) => pose.points),
    traces: poses.flatMap((pose) =>
      pose.linkage ? [pose.linkage.axlePath, ...pose.linkage.ghostAxlePaths] : [],
    ),
  }
}

/** Linear interpolation through the sweep, from one sample field to another. */
function interpolate(
  samples: readonly SuspensionSample[],
  from: 'stroke' | 'wheelTravel',
  to: 'stroke' | 'wheelTravel',
  value: number,
): number {
  const hi = samples.findIndex((s) => s[from] >= value)
  if (hi === 0) return samples[0]![to]
  if (hi < 0) return samples.at(-1)?.[to] ?? 0
  const a = samples[hi - 1]!
  const b = samples[hi]!
  return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to])
}

/** The rear end at `stroke`, as a fraction of its total wheel travel. */
function rearFraction(state: AppState, stroke: number): number {
  const samples = state.workingCopy?.sweep?.samples
  const total = rearTravel(state.workingCopy)?.wheelTravel
  if (!samples || !total) return 0
  return interpolate(samples, 'stroke', 'wheelTravel', stroke) / total
}

/** The shock stroke giving `fraction` of the total rear wheel travel. */
function rearStrokeAt(state: AppState, fraction: number): number {
  const samples = state.workingCopy?.sweep?.samples
  const total = rearTravel(state.workingCopy)?.wheelTravel
  if (!samples || !total) return 0
  return interpolate(samples, 'wheelTravel', 'stroke', fraction * total)
}

export interface SagPoint {
  /** Null without a working rear linkage. */
  rear: {
    /** % of shock stroke. */
    percent: number
    stroke: number
    wheelTravel: number
    /** % of total rear wheel travel. */
    wheelTravelPercent: number
  } | null
  /** Null for a rigid fork. */
  front: { percent: number; travel: number } | null
}

/**
 * Where each end sits at sag: the "Sag" preset, the sag display and later the
 * CoM and anti-squat stance all read it from here. Until springs land, the sag
 * point is the rider's target.
 */
export function sagPoint(state: AppState): SagPoint {
  const rear = rearTravel(state.workingCopy)
  const samples = state.workingCopy?.sweep?.samples
  const fork = forkTravel(state)
  let rearSag: SagPoint['rear'] = null
  if (rear && samples && rear.wheelTravel > 0) {
    const stroke = (state.rearSag / 100) * rear.stroke
    const wheelTravel = interpolate(samples, 'stroke', 'wheelTravel', stroke)
    rearSag = {
      percent: state.rearSag,
      stroke,
      wheelTravel,
      wheelTravelPercent: (wheelTravel / rear.wheelTravel) * 100,
    }
  }
  return {
    rear: rearSag,
    front: fork ? { percent: state.frontSag, travel: (state.frontSag / 100) * fork } : null,
  }
}

/** CoM height = BB height at the sag point + COM_STACK_FACTOR × stack (an approximation). */
export const COM_STACK_FACTOR = 1.2

/** CoM height override range (mm). */
export const COM_RANGE = { min: 300, max: 2500 } as const

export interface Pedalling {
  /** The CoM height in use (mm), the derived one, and whether the override is in use. */
  com: { height: number; derived: number; overridden: boolean }
  /**
   * The ground stance with the rear axle at `rearAxle` (nominal frame) and
   * the fork at its sag point; null where the geometry doesn't solve.
   */
  stanceAt: (rearAxle: Point) => GroundStance | null
}

/**
 * What the anti-squat and anti-rise curves need: the CoM height, derived once
 * at the sag point unless overridden, and the stance with the fork held at
 * sag. Null without a working rear linkage.
 */
export function pedalling(
  workingCopy: WorkingCopyState,
  sag: Travel,
  comOverride: number | null,
): Pedalling | null {
  const { geometry, linkage, sweep } = workingCopy
  if (workingCopy.error || !linkage || !sweep) return null
  const solveAt = (rearAxle: Point) => solve(geometry, { rearAxle, forkCompression: sag.front })
  const rear = poseAtStroke(linkage, sweep, sag.rear)
  const atSag = rear.ok ? solveAt(rear.pose.rearAxle) : null
  if (!atSag?.ok) return null
  const derived = atSag.derived.bbHeight + COM_STACK_FACTOR * atSag.derived.stack
  return {
    com: { height: comOverride ?? derived, derived, overridden: comOverride !== null },
    stanceAt: (rearAxle) => {
      const result = solveAt(rearAxle)
      return result.ok
        ? {
            toStance: result.toStance,
            rearContact: result.points.rearContact,
            frontContact: result.points.frontContact,
          }
        : null
    },
  }
}

function withFrontTravel(state: AppState, value: number): AppState {
  const travel = forkTravel(state)
  const frontTravel = clampTravel(value, travel ?? undefined)
  if (!state.linkTravel || !travel || !rearTravel(state.workingCopy)) {
    return { ...state, frontTravel }
  }
  return { ...state, frontTravel, rearStroke: rearStrokeAt(state, frontTravel / travel) }
}

function withRearStroke(state: AppState, value: number): AppState {
  const rearStroke = clampTravel(value, rearTravel(state.workingCopy)?.stroke)
  const travel = forkTravel(state)
  if (!state.linkTravel || !travel) return { ...state, rearStroke }
  return { ...state, rearStroke, frontTravel: rearFraction(state, rearStroke) * travel }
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
    case 'edit': {
      if (!state.workingCopy) return state
      const workingCopy = workingCopyReducer(state.workingCopy, action.action)
      // A shorter stroke pulls the rear back inside it.
      const rearStroke = clampTravel(state.rearStroke, rearTravel(workingCopy)?.stroke)
      return { ...state, workingCopy, rearStroke }
    }
    case 'reset':
      return state.configurationId
        ? withConfiguration(
            state,
            state.configurationId,
            { front: state.frontTravel, rear: state.rearStroke },
            state.workingCopy?.chips,
            state.plottedCogs,
            state.comOverride,
          )
        : state
    case 'setChip':
      return state.workingCopy
        ? {
            ...state,
            workingCopy: withChipSelection(
              state.workingCopy,
              { ...state.workingCopy.chips, [action.chip]: action.position },
              { kind: 'chip', chip: action.chip },
            ),
          }
        : state
    case 'setFrontTravel':
      return withFrontTravel(state, action.value)
    case 'setRearStroke':
      return withRearStroke(state, action.value)
    case 'setPlottedCogs':
      return { ...state, plottedCogs: action.cogs }
    case 'setComOverride':
      return {
        ...state,
        comOverride:
          action.value === null
            ? null
            : Math.min(COM_RANGE.max, Math.max(COM_RANGE.min, Math.round(action.value))),
      }
    case 'setLinkTravel':
      return { ...state, linkTravel: action.value }
    case 'setRearSag':
      return { ...state, rearSag: clampSag(action.value) }
    case 'setFrontSag':
      return { ...state, frontSag: clampSag(action.value) }
    case 'goToSag': {
      // Each end goes to its own sag point; the link doesn't apply.
      const sag = sagPoint(state)
      return {
        ...state,
        frontTravel: sag.front?.travel ?? state.frontTravel,
        rearStroke: sag.rear?.stroke ?? state.rearStroke,
      }
    }
    case 'setTravelFraction': {
      const fraction = Math.min(1, Math.max(0, action.value))
      return {
        ...state,
        frontTravel: fraction * (forkTravel(state) ?? 0),
        rearStroke: rearStrokeAt(state, fraction),
      }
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
