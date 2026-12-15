import { useCallback, useMemo, useState } from 'react'
import {
  canDragPivots,
  forkTravel,
  isModified,
  livePose,
  pedalling,
  plottedCog,
  rearTravel,
  sagPoint,
  springSetup,
  travelEnvelope,
  useAppState,
  type AppAction,
} from './app/appState'
import { openFile } from './app/openFile'
import { useTheme } from './app/theme'
import { usePlayback } from './app/usePlayback'
import BikeCanvas from './components/BikeCanvas'
import ChartPanel from './components/ChartPanel'
import ChipControls from './components/ChipControls'
import ComPanel from './components/ComPanel'
import DerivedPanel from './components/DerivedPanel'
import DrivetrainPanel from './components/DrivetrainPanel'
import ForkForceChart from './components/ForkForceChart'
import GeometryControls from './components/GeometryControls'
import LibraryPicker from './components/LibraryPicker'
import PivotsPanel from './components/PivotsPanel'
import SagPanel from './components/SagPanel'
import ShockPanel from './components/ShockPanel'
import SpringsPanel from './components/SpringsPanel'
import ThemeControl from './components/ThemeControl'
import TravelControls from './components/TravelControls'
import DraftedTrace from './components/trace/DraftedTrace'
import { envelopeBounds } from './drawing/viewport'
import { chipOverlays, chipsLocked, type WorkingCopyAction } from './editing/workingCopy'
import type { Point } from './geometry/solve'
import type { Selection } from './library/selection'
import type { DraftStore } from './tracing/drafts'
import { browserDraftStore } from './tracing/indexedDbDrafts'
import { newProject } from './tracing/session'

const NO_COGS: readonly number[] = []

/** The canvas refits per size file, library or loaded. */
function fitKey(selection: Selection): string {
  return selection.source === 'library' ? selection.path : `loaded:${selection.key}`
}

/** Opened on first use, so a page that never traces never touches storage. */
const BROWSER_DRAFTS = browserDraftStore()

interface Props {
  /** Where traces are saved as drafts; the browser's IndexedDB by default. */
  drafts?: DraftStore
}

export default function App({ drafts = BROWSER_DRAFTS }: Props) {
  const theme = useTheme()
  const { state, dispatch, select, addLoaded } = useAppState()
  const {
    index,
    selection,
    bike,
    configurationId,
    workingCopy,
    frontTravel,
    rearStroke,
    linkTravel,
    rearSag,
    frontSag,
    loadError,
  } = state
  const modified = isModified(state)
  const [tracing, setTracing] = useState(false)
  /** Mounted on first entry and kept, so leaving Trace mode keeps its undo history. */
  const [traced, setTraced] = useState(false)
  /** Why the last opened file wasn't loaded (the current bike stays), and its export warnings. */
  const [openStatus, setOpenStatus] = useState<{ errors: string[]; warnings: string[] } | null>(
    null,
  )
  const edit = useCallback(
    (action: WorkingCopyAction) => dispatch({ type: 'edit', action }),
    [dispatch],
  )
  const travel = forkTravel(state)
  const rear = rearTravel(workingCopy)
  const [playing, setPlaying] = usePlayback(
    useCallback((value: number) => dispatch({ type: 'setTravelFraction', value }), [dispatch]),
  )
  // Touching a slider or loading another bike takes over from the animation.
  const stopThen = (action: AppAction) => {
    setPlaying(false)
    dispatch(action)
  }
  const suspension = workingCopy?.suspension ?? null
  const drivetrain = suspension?.drivetrain
  const cogs = drivetrain?.cogs ?? NO_COGS
  // The canvas draws the chain on the plotted cog; the charts pick it out.
  const chainCog = plottedCog(cogs, state.plottedCog) ?? undefined
  // Each slider move solves only this pose; the sweep lives in the working copy.
  const pose = useMemo(
    () =>
      workingCopy
        ? livePose(workingCopy, { front: frontTravel, rear: rearStroke }, chainCog)
        : null,
    [workingCopy, frontTravel, rearStroke, chainCog],
  )
  const { riderWeight, rearBias, rateOverrides, pressureOverrides } = state
  // An air recommendation is a root search, so it isn't redone on a slider move.
  const springs = useMemo(
    () =>
      springSetup({
        workingCopy,
        riderWeight,
        rearBias,
        rearSag,
        frontSag,
        rateOverrides,
        pressureOverrides,
      }),
    [workingCopy, riderWeight, rearBias, rearSag, frontSag, rateOverrides, pressureOverrides],
  )
  const sag = sagPoint(state, springs)
  const sagRear = sag.rear?.stroke ?? 0
  const sagFront = sag.front?.travel ?? 0
  // Rebuilt when the linkage, the sag point or the CoM override changes, not on a slider move.
  const pedallingSetup = useMemo(
    () =>
      workingCopy
        ? pedalling(workingCopy, { front: sagFront, rear: sagRear }, state.comOverride)
        : null,
    [workingCopy, sagFront, sagRear, state.comOverride],
  )
  const overlays = useMemo(() => (workingCopy ? chipOverlays(workingCopy) : []), [workingCopy])
  // Fits every reachable pose, so moving a travel slider never refits.
  const bounds = useMemo(() => {
    if (!workingCopy) return null
    const { poses, traces } = travelEnvelope(workingCopy)
    return envelopeBounds(poses, traces)
  }, [workingCopy])
  // Pivots drag only at top-out with default chips, where the drawn linkage is the one the fields edit.
  const draggable = suspension !== null && canDragPivots(state)
  const stance = pose?.stance
  const handles = useMemo(
    () =>
      draggable && stance && suspension
        ? Object.entries(suspension.points).map(([id, at]) => ({ id, at: stance.toStance(at) }))
        : [],
    [draggable, stance, suspension],
  )
  // The pointer, in the ground stance, back to reference coordinates at the fields' 0.1 mm.
  // Both axes go in one edit, so each move re-sweeps once and never passes through an x-only pose.
  const dragPivot = (point: string, at: Point) => {
    const current = suspension?.points[point]
    if (!stance || !current) return
    const reference = stance.fromStance(at)
    const to = { x: Math.round(reference.x * 10) / 10, y: Math.round(reference.y * 10) / 10 }
    if (to.x !== current.x || to.y !== current.y) edit({ type: 'movePoint', point, to })
  }

  const enterTrace = () => {
    if (!bike || !configurationId || !workingCopy) return
    setPlaying(false)
    setTraced(true)
    setTracing(true)
  }
  const newTrace = () =>
    newProject(bike!, configurationId!, workingCopy!.geometry, workingCopy!.suspension?.drivetrain)

  const open = async (file: File) => {
    const opened = openFile(file.name, await file.text())
    setOpenStatus({ errors: opened.ok ? [] : opened.errors, warnings: opened.warnings })
    if (!opened.ok) return
    setPlaying(false)
    addLoaded(opened.bike)
  }

  return (
    <>
      {traced && (
        <div hidden={!tracing}>
          <DraftedTrace
            store={drafts}
            newTrace={newTrace}
            library={bike && configurationId ? { bike, configurationId } : null}
            active={tracing}
            onExit={() => setTracing(false)}
            onSend={(sent) => {
              setOpenStatus(null)
              addLoaded(sent)
              setTracing(false)
            }}
          />
        </div>
      )}
      <div
        hidden={tracing}
        className="flex min-h-screen flex-col bg-slate-50 text-slate-900 md:h-screen md:flex-row dark:bg-slate-950 dark:text-slate-100"
      >
        <aside
          aria-label="Bike controls"
          className="flex w-full shrink-0 flex-col gap-4 border-b border-slate-200 bg-white p-4 md:w-80 md:overflow-y-auto md:border-r md:border-b-0 dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="mr-auto text-lg font-semibold">Bike Geometry Sim</h1>
            <ThemeControl preference={theme.preference} onChange={theme.setPreference} />
            <button
              type="button"
              onClick={enterTrace}
              disabled={!workingCopy}
              className="rounded border border-slate-300 px-2 py-0.5 text-sm enabled:hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:enabled:hover:bg-slate-800"
            >
              Trace a bike
            </button>
          </div>
          {loadError && (
            <p
              role="alert"
              className="rounded border border-red-200 bg-red-50 p-2 text-sm break-words text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300"
            >
              {loadError}
            </p>
          )}
          {openStatus && openStatus.errors.length > 0 && (
            <div
              role="alert"
              className="rounded border border-red-200 bg-red-50 p-2 text-sm break-words text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300"
            >
              <p>The file wasn’t opened.</p>
              <ul className="list-disc pl-5">
                {openStatus.errors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </div>
          )}
          {openStatus && openStatus.warnings.length > 0 && (
            <ul
              aria-label="Open file warnings"
              className="list-disc rounded border border-amber-200 bg-amber-50 p-2 pl-6 text-sm break-words text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300"
            >
              {openStatus.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
          {index && selection && bike && configurationId && (
            <LibraryPicker
              index={index}
              selection={selection}
              loaded={state.loaded}
              bike={bike}
              configurationId={configurationId}
              onSelect={(request) => {
                setPlaying(false)
                setOpenStatus(null)
                select(request)
              }}
              onSelectConfiguration={(id) => stopThen({ type: 'selectConfiguration', id })}
            />
          )}
          <label className="flex items-center justify-between gap-2 text-sm text-slate-700 dark:text-slate-300">
            Open a bike file or tracing project
            <input
              type="file"
              accept=".json,application/json"
              aria-label="Open file"
              className="w-40 text-sm"
              onChange={async (e) => {
                const input = e.target
                const file = input.files?.[0]
                if (file) await open(file)
                input.value = ''
              }}
            />
          </label>
          {!workingCopy && !loadError && (
            <p className="text-sm text-slate-500 dark:text-slate-400">Loading library…</p>
          )}
          {workingCopy && (
            <>
              <div className="flex items-center justify-between gap-2">
                {modified ? (
                  <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900 dark:text-amber-300">
                    Modified
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'reset' })}
                  disabled={!modified}
                  className="rounded border border-slate-300 px-2 py-0.5 text-sm enabled:hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:enabled:hover:bg-slate-800"
                >
                  Reset to selected
                </button>
              </div>
              <TravelControls
                forkTravel={travel}
                frontTravel={frontTravel}
                onFrontTravel={(value) => stopThen({ type: 'setFrontTravel', value })}
                shockStroke={rear?.stroke ?? null}
                rearStroke={rearStroke}
                onRearStroke={(value) => stopThen({ type: 'setRearStroke', value })}
                linkTravel={linkTravel}
                onLinkTravel={(value) => dispatch({ type: 'setLinkTravel', value })}
                playing={playing}
                onPlaying={setPlaying}
                showVirtualPivot={state.showVirtualPivot}
                onShowVirtualPivot={(value) => dispatch({ type: 'setShowVirtualPivot', value })}
              />
              <ChipControls
                chips={workingCopy.suspension?.chips ?? []}
                selection={workingCopy.chips}
                locked={chipsLocked(workingCopy)}
                onChange={(chip, position) => dispatch({ type: 'setChip', chip, position })}
              />
              <SagPanel
                sag={sag}
                rearSag={rearSag}
                onRearSag={(value) => dispatch({ type: 'setRearSag', value })}
                frontSag={frontSag}
                onFrontSag={(value) => dispatch({ type: 'setFrontSag', value })}
                onGoToSag={() => stopThen({ type: 'goToSag' })}
              />
              <SpringsPanel
                springs={springs}
                riderWeight={state.riderWeight}
                onRiderWeight={(value) => dispatch({ type: 'setRiderWeight', value })}
                rearBias={state.rearBias}
                onRearBias={(value) => dispatch({ type: 'setRearBias', value })}
                onRateOverride={(end, value) => dispatch({ type: 'setRateOverride', end, value })}
                onSpringType={(end, springType) =>
                  dispatch({ type: 'setSpringType', end, springType })
                }
                onSpacers={(end, value) => dispatch({ type: 'setSpacers', end, value })}
                onPressureOverride={(end, value) =>
                  dispatch({ type: 'setPressureOverride', end, value })
                }
              />
              {drivetrain && (
                <DrivetrainPanel
                  drivetrain={drivetrain}
                  onChainring={(teeth) => edit({ type: 'setChainring', teeth })}
                  onCogs={(cogs) => edit({ type: 'setCogs', cogs })}
                  plotted={chainCog ?? null}
                  onPlotted={(cog) => dispatch({ type: 'setPlottedCog', cog })}
                />
              )}
              {pedallingSetup && (
                <ComPanel
                  com={pedallingSetup.com}
                  onOverride={(value) => dispatch({ type: 'setComOverride', value })}
                />
              )}
              {pose && <DerivedPanel derived={pose.derived} />}
              {suspension && (
                <>
                  <ShockPanel
                    shock={suspension.shock}
                    error={workingCopy.linkageError}
                    onChange={edit}
                  />
                  <PivotsPanel
                    points={suspension.points}
                    error={workingCopy.linkageError}
                    onChange={edit}
                  />
                </>
              )}
              <GeometryControls
                geometry={workingCopy.geometry}
                error={workingCopy.error}
                dispatch={edit}
                hasLinkage={suspension !== null}
              />
            </>
          )}
        </aside>
        {/* The drawing stays in view; only the charts beneath it scroll. */}
        <main className="flex min-h-[50vh] flex-1 flex-col md:min-h-0">
          {/* In dark mode the drawing sits on a light grey inset panel so dark frames stay visible. */}
          <section
            aria-label="Bike drawing"
            className="flex min-h-[50vh] flex-1 p-4 md:min-h-0 dark:m-3 dark:rounded-lg dark:bg-slate-300"
          >
            {/* Refit per size file only: configurations keep the scale so they can be compared. */}
            {pose && (
              <BikeCanvas
                points={pose.points}
                linkage={pose.linkage}
                showVirtualPivot={state.showVirtualPivot}
                bounds={bounds ?? undefined}
                fitKey={selection && fitKey(selection)}
                handles={handles}
                onDrag={dragPivot}
              >
                {rear && (
                  <>
                    <p>
                      Rear wheel travel {Math.round(pose.rearWheelTravel ?? 0)} mm /{' '}
                      {Math.round(rear.wheelTravel)} mm
                    </p>
                    <p>
                      Shock stroke {Number(rearStroke.toFixed(1))} / {rear.stroke} mm
                    </p>
                  </>
                )}
                {travel !== null && (
                  <p>
                    Fork travel {Math.round(frontTravel)} / {travel} mm
                  </p>
                )}
                {/* Inside the readout box, which stays light in both themes: no dark: partner. */}
                {suspension && !draggable && (
                  <p className="text-xs text-slate-500">
                    Return to top-out with default chips to drag pivots.
                  </p>
                )}
              </BikeCanvas>
            )}
          </section>
          {(springs.rear || springs.front) && (
            <section
              aria-label="Suspension charts"
              className="grid grid-cols-1 gap-4 border-t border-slate-200 bg-white p-4 md:max-h-[45%] md:overflow-y-auto lg:grid-cols-2 dark:border-slate-700 dark:bg-slate-900"
            >
              {workingCopy?.sweep && workingCopy.linkage && (
                <ChartPanel
                  sweep={workingCopy.sweep}
                  linkage={workingCopy.linkage}
                  cogs={cogs}
                  plottedCog={chainCog ?? null}
                  pedalling={pedallingSetup}
                  overlays={overlays}
                  rearStroke={rearStroke}
                  rearWheelTravel={pose?.rearWheelTravel ?? null}
                  spring={springs.rear}
                  sag={sag.rear}
                />
              )}
              {springs.front && travel !== null && (
                <ForkForceChart
                  spring={springs.front}
                  forkTravel={travel}
                  frontTravel={frontTravel}
                  sag={sag.front}
                />
              )}
            </section>
          )}
        </main>
      </div>
    </>
  )
}
