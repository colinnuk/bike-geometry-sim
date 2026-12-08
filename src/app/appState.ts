/**
 * App state: the library selection, the loaded bike file and the working copy
 * of the selected configuration. Library data is never mutated; edits only
 * replace the working copy.
 */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import {
  chipOverlays,
  initWorkingCopy,
  withChipSelection,
  workingCopyReducer,
  type WorkingCopyAction,
  type WorkingCopyState,
} from '../editing/workingCopy'
import { solve, type BikePoints, type Derived, type Geometry, type Point } from '../geometry/solve'
import { shockBodyLength, type LinkageDrawing } from '../drawing/draw'
import { resolveOutline } from '../drawing/outline'
import { icPathRuns } from '../drawing/virtualPivot'
import { FRAME_BODY, type BikeConfiguration, type BikeFile } from '../library/bikeSchema'
import type { LibraryIndex } from '../library/buildLibrary'
import { loadBike, loadIndex } from '../library/loadLibrary'
import {
  INITIAL_SELECTION,
  loadedKey,
  resolveSelection,
  type LibraryRequest,
  type LoadedBike,
  type Selection,
  type SelectionRequest,
} from '../library/selection'
import {
  chainRuns,
  chipMovedPoints,
  poseAtStroke,
  type ChainWrap,
  type ChipSelection,
  type GroundStance,
  type InstantCentre,
  type SuspensionSample,
  type Sweep,
} from '../suspension/kinematics'
import {
  LB_PER_IN,
  PSI_KPA,
  airForce,
  airTravelLimit,
  coilForce,
  defaultAirSpring,
  isCoil,
  forkCurve,
  nearestStandardRate,
  recommendedAirPressure,
  recommendedCoilRate,
  solveSag,
  wheelLoad,
  type AirSpring,
  type LeverageCurve,
  type Sag,
  type SpringSpec,
} from '../suspension/springs'
import {
  browserStorage,
  readSession,
  savedRequest,
  savedRestore,
  sessionFrom,
  writeSession,
  type BikeRestore,
  type SavedRider,
} from './persistence'

export interface AppState {
  index: LibraryIndex | null
  /** The loaded size file's selection; only changes once a file loads. */
  selection: Selection | null
  /** Bikes loaded this session (opened from a file), never stored. */
  loaded: LoadedBike[]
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
   * Per-bike session state, like `frontTravel`: the cog (teeth) the chain is
   * drawn on and the per-cog charts pick out; null for the default. Read it
   * through `plottedCog`.
   */
  plottedCog: number | null
  /** Per-bike session state, like `frontTravel`: the CoM height (mm) override; null for derived. */
  comOverride: number | null
  /** Per-bike session state, like `frontTravel`: coil rate overrides (lb/in); null for recommended. */
  rateOverrides: RateOverrides
  /** Per-bike session state, like `frontTravel`: air pressure overrides (psi); null for recommended. */
  pressureOverrides: PressureOverrides
  /**
   * Rider state, kept across bike switches: moving either travel slider sets
   * the other end to the same % of its wheel travel.
   */
  linkTravel: boolean
  /** Rider state: rear target sag, % of shock stroke. */
  rearSag: number
  /** Rider state: front target sag, % of fork travel. */
  frontSag: number
  /** Rider state: rider weight with kit (kg). */
  riderWeight: number
  /** Rider state: the share of the rider's weight on the rear wheel (%). */
  rearBias: number
  /** Rider state: whether the drawing shows the rear's virtual pivot (instant centre). */
  showVirtualPivot: boolean
  loadError: string | null
}

export type AppAction =
  | { type: 'indexLoaded'; index: LibraryIndex }
  /** `restore` brings back a saved session's per-bike settings (configuration, chips, overrides). */
  | { type: 'bikeLoaded'; selection: Selection; bike: BikeFile; restore?: BikeRestore | null }
  | { type: 'loadFailed'; message: string }
  /** Adds a bike to the loaded bikes, replacing one with the same key, and selects it. */
  | { type: 'loadedBikeAdded'; bike: BikeFile }
  /** Selects a loaded bike by its key. */
  | { type: 'selectLoaded'; key: string }
  | { type: 'selectConfiguration'; id: string }
  | { type: 'edit'; action: WorkingCopyAction }
  | { type: 'reset' }
  /** Per-bike session state, kept by Reset: moves one chip to a position. */
  | { type: 'setChip'; chip: string; position: string }
  | { type: 'setFrontTravel'; value: number }
  | { type: 'setRearStroke'; value: number }
  /** Per-bike session state, kept by Reset: the cog (teeth) the chain is drawn on. */
  | { type: 'setPlottedCog'; cog: number }
  /** Per-bike session state, kept by Reset: the CoM height override (mm); null for derived. */
  | { type: 'setComOverride'; value: number | null }
  | { type: 'setLinkTravel'; value: boolean }
  | { type: 'setRearSag'; value: number }
  | { type: 'setFrontSag'; value: number }
  | { type: 'setRiderWeight'; value: number }
  | { type: 'setRearBias'; value: number }
  | { type: 'setShowVirtualPivot'; value: boolean }
  /** Per-bike session state, kept by Reset: an end's coil rate (lb/in); null for recommended. */
  | { type: 'setRateOverride'; end: SpringEnd; value: number | null }
  /**
   * File-backed (Modified): an end's spring type. Air takes the file's air
   * chamber, else the approximate defaults.
   */
  | { type: 'setSpringType'; end: SpringEnd; springType: SpringSpec['type'] }
  /** File-backed (Modified): an air spring's spacer count. */
  | { type: 'setSpacers'; end: SpringEnd; value: number }
  /** Per-bike session state, kept by Reset: an end's air pressure (psi); null for recommended. */
  | { type: 'setPressureOverride'; end: SpringEnd; value: number | null }
  /** The "Sag" preset: every available end to its sag point. */
  | { type: 'goToSag' }
  /** Every available end to `value` (0–1) of its wheel travel, as the animation plays it. */
  | { type: 'setTravelFraction'; value: number }

export type SpringEnd = 'front' | 'rear'

/** Coil rate overrides (lb/in) per end; null uses the recommended rate. */
export type RateOverrides = Record<SpringEnd, number | null>

/** Air pressure overrides (psi) per end; null uses the recommended pressure. */
export type PressureOverrides = Record<SpringEnd, number | null>

const NO_RATE_OVERRIDES: RateOverrides = { front: null, rear: null }
const NO_PRESSURE_OVERRIDES: PressureOverrides = { front: null, rear: null }

export const initialAppState: AppState = {
  index: null,
  selection: null,
  loaded: [],
  bike: null,
  configurationId: null,
  workingCopy: null,
  frontTravel: 0,
  rearStroke: 0,
  plottedCog: null,
  comOverride: null,
  rateOverrides: NO_RATE_OVERRIDES,
  pressureOverrides: NO_PRESSURE_OVERRIDES,
  linkTravel: true,
  rearSag: 30,
  frontSag: 20,
  riderWeight: 80,
  rearBias: 60,
  showVirtualPivot: false,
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

/** A spring that says coil is the same as no spring: coil is the default. */
function withoutCoil<T extends { spring?: SpringSpec }>(part: T): T {
  return part.spring?.type === 'coil' ? { ...part, spring: undefined } : part
}

/**
 * Whether the working copy differs from the selected library configuration.
 * An absent spring and a coil count as the same.
 */
export function isModified(state: AppState): boolean {
  const config = selectedConfiguration(state)
  if (!config || !state.workingCopy) return false
  const { geometry, suspension } = state.workingCopy
  const fileGeometry = geometryOf(config)
  const fileSuspension = config.suspension ?? null
  return (
    !deepEqual(
      { ...geometry, fork: withoutCoil(geometry.fork) },
      { ...fileGeometry, fork: withoutCoil(fileGeometry.fork) },
    ) ||
    !deepEqual(
      suspension && { ...suspension, shock: withoutCoil(suspension.shock) },
      fileSuspension && { ...fileSuspension, shock: withoutCoil(fileSuspension.shock) },
    )
  )
}

/** The working copy's fork travel in mm, or null for a rigid fork. */
export function forkTravel(state: Pick<AppState, 'workingCopy'>): number | null {
  return state.workingCopy?.geometry.fork.travel ?? null
}

function clampTravel(value: number, travel: number | undefined): number {
  return Math.min(travel ?? 0, Math.max(0, value))
}

/** Target sag range, in %, for both ends. */
export const SAG_RANGE = { min: 0, max: 50 } as const

/** Rider weight with kit (kg). */
export const RIDER_WEIGHT_RANGE = { min: 30, max: 200 } as const

/** The rider's weight on the rear wheel (%). */
export const REAR_BIAS_RANGE = { min: 30, max: 80 } as const

/** Coil rate override range per end (lb/in). */
export const RATE_RANGE = {
  rear: { min: 100, max: 1500 },
  front: { min: 10, max: 300 },
} as const

/** Air pressure override range per end (psi). */
export const PRESSURE_RANGE = {
  rear: { min: 30, max: 600 },
  front: { min: 10, max: 300 },
} as const

/** `value` rounded to a whole number inside `range`. */
function clampTo(range: { min: number; max: number }, value: number): number {
  return Math.min(range.max, Math.max(range.min, Math.round(value)))
}

function clampSag(value: number): number {
  return clampTo(SAG_RANGE, value)
}

function withConfiguration(
  state: AppState,
  id: string,
  travel: Travel = { front: 0, rear: 0 },
  chips: ChipSelection = {},
  cog: number | null = null,
  comOverride: number | null = null,
  rateOverrides: RateOverrides = NO_RATE_OVERRIDES,
  pressureOverrides: PressureOverrides = NO_PRESSURE_OVERRIDES,
): AppState {
  const config = state.bike?.configurations.find((c) => c.id === id)
  if (!config) return state
  return {
    ...state,
    configurationId: id,
    workingCopy: initWorkingCopy(geometryOf(config), config.suspension ?? null, chips),
    frontTravel: clampTravel(travel.front, config.fork.travel),
    rearStroke: clampTravel(travel.rear, config.suspension?.shock.stroke),
    plottedCog: cog,
    comOverride,
    rateOverrides,
    pressureOverrides,
  }
}

const middleCog = (cogs: readonly number[]) => cogs[Math.floor(cogs.length / 2)]!

/**
 * The cog the chain is drawn on: the `chosen` one (the state's `plottedCog`)
 * while the cassette still has it, otherwise the middle cog; null with no cogs.
 */
export function plottedCog(cogs: readonly number[], chosen: number | null): number | null {
  if (cogs.length === 0) return null
  return chosen !== null && cogs.includes(chosen) ? chosen : middleCog(cogs)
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
  // Outlines resolve in the stance against the posed points and the solver's
  // landmarks; a body with an outline is drawn as that instead of a tube or plate.
  const outlines = suspension.outlines ?? []
  const outlined = new Set(outlines.map((outline) => outline.body))
  const posed = Object.fromEntries(Object.keys(pose.points).map((point) => [point, at(point)]))
  const silhouettes = (frame: boolean) =>
    outlines
      .filter((outline) => (outline.body === FRAME_BODY) === frame)
      .map((outline) => resolveOutline(outline, posed, result.points))
  const plain = suspension.bodies.filter((b) => !outlined.has(b.id))
  const chains = chainRuns(suspension, pose, cog ?? middleCog(suspension.drivetrain.cogs))
  // A direction turns with the stance; a point moves with it.
  const icInStance = (ic: InstantCentre | null): InstantCentre | null => {
    if (!ic) return null
    if (ic.kind === 'point') return { kind: 'point', ...result.toStance(ic) }
    const origin = result.toStance({ x: 0, y: 0 })
    const tip = result.toStance(ic.direction)
    return { kind: 'infinite', direction: { x: tip.x - origin.x, y: tip.y - origin.y } }
  }
  // Rotating into the stance keeps each wrap's radius and sweep.
  const inStance = (wraps: ChainWrap[]) =>
    wraps.map((wrap) => ({
      ...wrap,
      centre: result.toStance(wrap.centre),
      from: result.toStance(wrap.from),
    }))
  return {
    points: result.points,
    derived: result.derived,
    linkage: {
      frame: plain.find((b) => b.id === FRAME_BODY)?.points.map(at) ?? [],
      bodies: plain.filter((b) => b.id !== FRAME_BODY).map((b) => b.points.map(at)),
      outlines: { frame: silhouettes(true), bodies: silhouettes(false) },
      pivots: pivots.filter((point) => !moved.has(point)).map(at),
      chipPivots: pivots.filter((point) => moved.has(point)).map(at),
      shock: {
        bodyEye: at(suspension.shock.bodyEye),
        shaftEye: at(suspension.shock.shaftEye),
        bodyLength: shockBodyLength(suspension.shock),
        eyeToEye: suspension.shock.eyeToEye,
        stroke: suspension.shock.stroke,
        // The working copy's spring, as the Springs panel has it: absent means coil.
        spring: isCoil(suspension.shock.spring) ? 'coil' : 'air',
      },
      axlePath: axlePath(sweep),
      ghostAxlePaths: (chipOverlays(workingCopy) ?? [])
        .filter((overlay) => !overlay.active)
        .map((overlay) => axlePath(overlay.sweep)),
      chain: inStance(chains.main),
      primaryChain: inStance(chains.primary),
      virtualPivot: {
        centre: icInStance(pose.instantCentres.axle),
        axle: result.toStance(pose.rearAxle),
        // Like the axle path, frame-relative, so it follows the frame's stance.
        path: icPathRuns(
          sweep.samples.map((sample) => ({
            centre: sample.instantCentres.axle,
            axle: sample.rearAxle,
          })),
        ).map((run) => run.map(result.toStance)),
      },
    },
    rearWheelTravel: pose.wheelTravel,
    stance: result,
  }
}

/**
 * The working copy with its last valid geometry while the geometry is
 * invalid, as a broken linkage keeps its last valid sweep: the drawing,
 * travel and charts carry on from it. Null before anything has solved.
 */
function lastValidCopy(workingCopy: WorkingCopyState): WorkingCopyState | null {
  if (!workingCopy.error) return workingCopy
  const { lastValid } = workingCopy
  return lastValid && { ...workingCopy, geometry: lastValid.geometry, error: null }
}

/**
 * The bike at the current travel, with the chain on `cog`, drawn from the
 * last valid geometry while the geometry is invalid.
 */
export function livePose(workingCopy: WorkingCopyState, travel: Travel, cog?: number): Pose | null {
  const valid = lastValidCopy(workingCopy)
  const pose = valid && poseAt(valid, travel, cog)
  if (pose) return pose
  return (
    workingCopy.lastValid && {
      points: workingCopy.lastValid.points,
      derived: workingCopy.lastValid.derived,
      linkage: null,
      rearWheelTravel: null,
      stance: null,
    }
  )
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
export function travelEnvelope(working: WorkingCopyState): {
  poses: BikePoints[]
  traces: Point[][]
} {
  const workingCopy = lastValidCopy(working)
  if (!workingCopy) return { poses: [], traces: [] }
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

/** What every spring end has, coil or air. */
interface SpringSetupBase {
  /** The static wheel load (N). */
  load: number
  /** The leverage over the shock stroke, or 1:1 over the fork travel. */
  curve: LeverageCurve
  /** The spring force (N at the shock or fork) at a stroke (mm); null without a spring in use. */
  force: ((stroke: number) => number) | null
  overridden: boolean
  /** Where the spring in use settles under the load. */
  sag: Sag
}

/** What the spring setup depends on: none of it moves with the travel sliders. */
export type SpringInputs = Pick<
  AppState,
  | 'workingCopy'
  | 'riderWeight'
  | 'rearBias'
  | 'rearSag'
  | 'frontSag'
  | 'rateOverrides'
  | 'pressureOverrides'
>

/** One end's spring, set up for the rider. */
export type SpringSetup = SpringSetupBase &
  (
    | {
        type: 'coil'
        /** The recommended rate (lb/in), exact and the nearest standard; null for a 0% target. */
        recommended: { exact: number; standard: number } | null
        /** The rate in use (lb/in): the override, else the exact recommendation. */
        rate: number | null
      }
    | {
        type: 'air'
        spring: AirSpring
        /** The recommended set pressure (psi); null for a 0% target. */
        recommended: number | null
        /** The pressure in use (psi): the override, else the recommendation. */
        pressure: number | null
      }
  )

/** Where `force` settles under `load`; top-out without a spring in use. */
function sagOf(
  force: ((stroke: number) => number) | null,
  curve: LeverageCurve,
  load: number,
): Sag {
  return force ? solveSag(force, curve, load) : { status: 'topOut', stroke: 0 }
}

function coilSetup(
  load: number,
  curve: LeverageCurve,
  target: number,
  override: number | null,
): SpringSetup {
  const exact = recommendedCoilRate(load, curve, target)
  const rate = override ?? (exact === null ? null : exact / LB_PER_IN)
  const force = rate === null ? null : (s: number) => coilForce(rate * LB_PER_IN, s)
  return {
    type: 'coil',
    load,
    curve,
    force,
    recommended:
      exact === null ? null : { exact: exact / LB_PER_IN, standard: nearestStandardRate(exact) },
    rate,
    overridden: override !== null,
    sag: sagOf(force, curve, load),
  }
}

function airSetup(
  spring: AirSpring,
  load: number,
  curve: LeverageCurve,
  target: number,
  override: number | null,
): SpringSetup {
  const exact = recommendedAirPressure(spring, load, curve, target)
  const pressure = override ?? (exact === null ? null : exact / PSI_KPA)
  const force = pressure === null ? null : (s: number) => airForce(spring, pressure * PSI_KPA, s)
  return {
    type: 'air',
    spring,
    load,
    curve,
    force,
    recommended: exact === null ? null : exact / PSI_KPA,
    pressure,
    overridden: override !== null,
    sag: sagOf(force, curve, load),
  }
}

function endSetup(
  spring: SpringSpec | undefined,
  load: number,
  curve: LeverageCurve,
  target: number,
  overrides: { rate: number | null; pressure: number | null },
): SpringSetup {
  return spring?.type === 'air'
    ? airSetup(spring, load, curve, target, overrides.pressure)
    : coilSetup(load, curve, target, overrides.rate)
}

/** Each end's spring as the working copy has it: absent means coil. */
export function springSpecs(
  state: Pick<AppState, 'workingCopy'>,
): Record<SpringEnd, SpringSpec | undefined> {
  return {
    rear: state.workingCopy?.suspension?.shock.spring,
    front: state.workingCopy?.geometry.fork.spring,
  }
}

/**
 * Each end's spring for the rider's weight, bias and target sag: null
 * without a working rear linkage, or for a rigid fork.
 */
export function springSetup(state: SpringInputs): Record<SpringEnd, SpringSetup | null> {
  const rear = rearTravel(state.workingCopy)
  const samples = state.workingCopy?.sweep?.samples
  const fork = forkTravel(state)
  const bias = state.rearBias / 100
  const specs = springSpecs(state)
  const overrides = (end: SpringEnd) => ({
    rate: state.rateOverrides[end],
    pressure: state.pressureOverrides[end],
  })
  return {
    rear:
      rear && samples && rear.wheelTravel > 0
        ? endSetup(
            specs.rear,
            wheelLoad(state.riderWeight, bias),
            samples,
            (state.rearSag / 100) * rear.stroke,
            overrides('rear'),
          )
        : null,
    front: fork
      ? endSetup(
          specs.front,
          wheelLoad(state.riderWeight, 1 - bias),
          forkCurve(fork),
          (state.frontSag / 100) * fork,
          overrides('front'),
        )
      : null,
  }
}

/**
 * The air spring an end switches to: the file's own air chamber if it has
 * one that takes the current stroke or fork travel, else the approximate
 * defaults for that travel.
 */
function airSpringFor(state: AppState, end: SpringEnd): AirSpring | null {
  const config = selectedConfiguration(state)
  const file = end === 'rear' ? config?.suspension?.shock.spring : config?.fork.spring
  const travel = end === 'rear' ? state.workingCopy?.suspension?.shock.stroke : forkTravel(state)
  if (!travel) return null
  if (file?.type === 'air' && travel < airTravelLimit(file)) return file
  return defaultAirSpring(end === 'rear' ? 'shock' : 'fork', travel)
}

/** The working-copy edit that sets an end's spring. */
function withSpring(state: AppState, end: SpringEnd, spring: SpringSpec): AppState {
  return appReducer(state, {
    type: 'edit',
    action: { type: 'setSpring', end: end === 'rear' ? 'shock' : 'fork', spring },
  })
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
    status: Sag['status']
  } | null
  /** Null for a rigid fork. */
  front: { percent: number; travel: number; status: Sag['status'] } | null
}

/**
 * Where each end sits at sag: the actual sag of its spring under the rider.
 * The "Sag" preset, the sag display, the CoM and the anti-squat stance all
 * read it from here.
 */
export function sagPoint(state: AppState, springs = springSetup(state)): SagPoint {
  const rear = rearTravel(state.workingCopy)
  const samples = state.workingCopy?.sweep?.samples
  const fork = forkTravel(state)
  let rearSag: SagPoint['rear'] = null
  if (rear && samples && springs.rear) {
    const { stroke, status } = springs.rear.sag
    const wheelTravel = interpolate(samples, 'stroke', 'wheelTravel', stroke)
    rearSag = {
      percent: (stroke / rear.stroke) * 100,
      stroke,
      wheelTravel,
      wheelTravelPercent: (wheelTravel / rear.wheelTravel) * 100,
      status,
    }
  }
  const front = springs.front?.sag
  return {
    rear: rearSag,
    front:
      fork && front
        ? { percent: (front.stroke / fork) * 100, travel: front.stroke, status: front.status }
        : null,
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
  const valid = lastValidCopy(workingCopy)
  if (!valid?.linkage || !valid.sweep) return null
  const { geometry, linkage, sweep } = valid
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
    case 'bikeLoaded': {
      const loaded = { ...state, selection: action.selection, bike: action.bike, loadError: null }
      const { restore } = action
      const restored =
        restore &&
        withConfiguration(
          loaded,
          restore.configurationId,
          undefined,
          restore.chips,
          restore.plottedCog,
          restore.comOverride,
          restore.rateOverrides,
          restore.pressureOverrides,
        )
      // A saved configuration the file no longer has falls back to the default.
      return restored && restored.configurationId === restore.configurationId
        ? restored
        : withConfiguration(loaded, action.bike.defaultConfiguration)
    }
    case 'loadFailed':
      return { ...state, loadError: action.message }
    case 'loadedBikeAdded': {
      const key = loadedKey(action.bike)
      const entry = { key, bike: action.bike }
      const loaded = state.loaded.some((existing) => existing.key === key)
        ? state.loaded.map((existing) => (existing.key === key ? entry : existing))
        : [...state.loaded, entry]
      return appReducer({ ...state, loaded }, { type: 'selectLoaded', key })
    }
    case 'selectLoaded': {
      const entry = state.loaded.find((loaded) => loaded.key === action.key)
      return entry
        ? appReducer(state, {
            type: 'bikeLoaded',
            selection: { source: 'loaded', key: entry.key },
            bike: entry.bike,
          })
        : state
    }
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
            state.plottedCog,
            state.comOverride,
            state.rateOverrides,
            state.pressureOverrides,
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
    case 'setPlottedCog':
      return { ...state, plottedCog: action.cog }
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
    case 'setRiderWeight':
      return { ...state, riderWeight: clampTo(RIDER_WEIGHT_RANGE, action.value) }
    case 'setRearBias':
      return { ...state, rearBias: clampTo(REAR_BIAS_RANGE, action.value) }
    case 'setShowVirtualPivot':
      return { ...state, showVirtualPivot: action.value }
    case 'setRateOverride':
      return {
        ...state,
        rateOverrides: {
          ...state.rateOverrides,
          [action.end]:
            action.value === null ? null : clampTo(RATE_RANGE[action.end], action.value),
        },
      }
    case 'setSpringType': {
      if (action.springType === 'coil') return withSpring(state, action.end, { type: 'coil' })
      const air = airSpringFor(state, action.end)
      return air ? withSpring(state, action.end, air) : state
    }
    case 'setSpacers': {
      const spring = springSpecs(state)[action.end]
      if (spring?.type !== 'air' || !Number.isFinite(action.value)) return state
      return withSpring(state, action.end, { ...spring, spacers: action.value })
    }
    case 'setPressureOverride':
      return {
        ...state,
        pressureOverrides: {
          ...state.pressureOverrides,
          [action.end]:
            action.value === null ? null : clampTo(PRESSURE_RANGE[action.end], action.value),
        },
      }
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

/** `state` with the saved rider settings, clamped as the sliders clamp them. */
export function withRider(state: AppState, rider: SavedRider): AppState {
  const actions: AppAction[] = [
    { type: 'setLinkTravel', value: rider.linkTravel },
    { type: 'setRearSag', value: rider.rearSag },
    { type: 'setFrontSag', value: rider.frontSag },
    { type: 'setRiderWeight', value: rider.riderWeight },
    { type: 'setRearBias', value: rider.rearBias },
    { type: 'setShowVirtualPivot', value: rider.showVirtualPivot ?? false },
  ]
  return actions.reduce(appReducer, state)
}

/**
 * App state plus library loading: the index on mount, then size files on
 * selection. Loaded bikes come from memory, without a fetch. The last library
 * bike and the rider's settings are saved to localStorage and restored on load.
 */
export function useAppState() {
  // Read once: the session the app opened with.
  const [saved] = useState(() => readSession(browserStorage()))
  const [state, dispatch] = useReducer(appReducer, initialAppState, (initial) =>
    saved ? withRider(initial, saved.rider) : initial,
  )
  // Only the latest request may update state, so a slow, stale load can't win.
  const latestRequest = useRef(0)
  // The saved per-bike settings apply to the first load only.
  const pendingRestore = useRef(saved)
  // What was last written, so a bike opened from a file keeps the library bike saved.
  const lastSaved = useRef(saved)

  const loadSelection = useCallback(async (index: LibraryIndex, request: LibraryRequest) => {
    const id = ++latestRequest.current
    const selection = resolveSelection(index, request)
    const restoreFrom = pendingRestore.current
    pendingRestore.current = null
    if (!selection) {
      dispatch({ type: 'loadFailed', message: 'The bike library is empty.' })
      return
    }
    const loaded = await loadBike(selection.path)
    if (id !== latestRequest.current) return
    dispatch(
      loaded.ok
        ? {
            type: 'bikeLoaded',
            selection,
            bike: loaded.value,
            restore: savedRestore(restoreFrom, selection.path),
          }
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
      void loadSelection(loaded.value, savedRequest(saved, INITIAL_SELECTION))
    })
    return () => {
      cancelled = true
    }
  }, [loadSelection, saved])

  useEffect(() => {
    // Nothing to save until the first bike is in.
    if (!state.workingCopy) return
    const session = sessionFrom(state, lastSaved.current)
    // Travel changes every frame while playing; only write what's changed.
    if (JSON.stringify(session) === JSON.stringify(lastSaved.current)) return
    lastSaved.current = session
    writeSession(browserStorage(), session)
  }, [state])

  const select = useCallback(
    (request: SelectionRequest) => {
      if ('source' in request) {
        // A library load still in flight is now stale.
        ++latestRequest.current
        dispatch({ type: 'selectLoaded', key: request.key })
      } else if (state.index) {
        void loadSelection(state.index, request)
      }
    },
    [state.index, loadSelection],
  )

  /** Adds a bike to the loaded bikes and selects it; a library load in flight is now stale. */
  const addLoaded = useCallback((bike: BikeFile) => {
    ++latestRequest.current
    dispatch({ type: 'loadedBikeAdded', bike })
  }, [])

  return { state, dispatch, select, addLoaded }
}
