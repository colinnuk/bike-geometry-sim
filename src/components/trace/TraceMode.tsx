import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { smoothMidpoint } from '../../drawing/draw'
import type { Point } from '../../geometry/solve'
import type { BikeFile } from '../../library/bikeSchema'
import { applyTemplate, importBike } from '../../tracing/convert'
import { landmarkTargets, toPx } from '../../tracing/fit'
import { ghostPoints, projectTemplate, templatePoints, unplacedPoints } from '../../tracing/ghosts'
import { linkedPairs } from '../../tracing/linked'
import {
  backStep,
  guideSteps,
  shownStep,
  skipStep,
  type GuideNav,
  type GuideStep,
} from '../../tracing/guide'
import { guessOutlines } from '../../tracing/guess'
import { canRedo, canUndo, startHistory, withHistory } from '../../tracing/history'
import { readPhoto } from '../../tracing/photo'
import {
  hasWork,
  MIN_RING,
  outlinesOnPhoto,
  pendingOutlines,
  pointNames,
  type MmOutline,
  type TraceAction,
  traceLinkage,
  traceReducer,
  traceResults,
} from '../../tracing/session'
import { TEMPLATES } from '../../tracing/templates'
import type { CalibrationLandmark, TraceProject } from '../../tracing/traceSchema'
import Chart from '../Chart'
import CalibrationPanel from './CalibrationPanel'
import CheckedText from './CheckedText'
import ConfirmDialog from './ConfirmDialog'
import FilePanel from './FilePanel'
import GeometryPanel from './GeometryPanel'
import GuideBar from './GuideBar'
import OutlinesPanel from './OutlinesPanel'
import ConstraintsPanel from './ConstraintsPanel'
import { BUTTON, FILE_INPUT, urlOrEmpty } from './format'
import PointsPanel from './PointsPanel'
import TopologyPanel from './TopologyPanel'
import TraceCanvas, { type Marker, type Shape } from './TraceCanvas'

/** `guided`: armed by the Next step bar, which arms the following step once this one is placed. */
type Armed =
  | { kind: 'landmark'; name: CalibrationLandmark; guided?: boolean }
  | { kind: 'point'; name: string; guided?: boolean }
  /** Clicking out a new outline's path on `body`, or (with `outline`) a hole in that outline. */
  | { kind: 'outline'; body: string; outline: number | null; ring: Point[] }

/** An outline vertex: `ring` 0 is the path, 1 on its holes. */
interface VertexRef {
  ring: number
  vertex: number
}

interface Props {
  /** The project to start from; read once. */
  initial: TraceProject
  /** The bike the main view has selected, which the trace can start from. */
  library: { bike: BikeFile; configurationId: string } | null
  /** The stored photo of `initial`, decoded to show it. */
  storedPhoto?: { blob: Blob; sha256: string } | null
  /** Whether the mode is on screen; its keyboard shortcuts only work while it is. */
  active?: boolean
  /** Each change to the project, from the first one on (not `initial` itself). */
  onChange?: (project: TraceProject) => void
  /** A photo file loaded, to be saved with the trace. */
  onPhotoFile?: (file: Blob, sha256: string) => void
  /** Shown at the top of the sidebar: the drafts, and any notice about saving them. */
  drafts?: ReactNode
  onExit: () => void
  /** Takes the exported trace to the main view as a loaded bike. */
  onSend: (bike: BikeFile) => void
}

const NO_POINTS: Readonly<Record<string, Point>> = {}

const START: GuideNav = { skipped: [], visiting: null }

const REPLACE_TRACE =
  "This replaces your current trace with the one you're opening. Undo brings it back."
const REPLACE_LINKAGE =
  'This starts the linkage again on the template, clearing its placed points, typed values and constraints. Undo brings them back.'

/** What the canvas is armed with for a walkthrough step: nothing for the photo or template. */
function armFor(step: GuideStep | null): Armed | null {
  if (step?.kind === 'landmark') return { kind: 'landmark', name: step.landmark, guided: true }
  if (step?.kind === 'point') return { kind: 'point', name: step.point, guided: true }
  return null
}

/** Whether two armings place the same landmark or point. */
function sameTarget(a: Armed | null, b: Armed | null) {
  return (
    a !== null &&
    b !== null &&
    a.kind === b.kind &&
    a.kind !== 'outline' &&
    a.name === (b as typeof a).name
  )
}

const traceHistory = withHistory(traceReducer)

/** Focus where the browser's own undo should win: a field being typed in. */
function isTyping(target: EventTarget | null) {
  return (
    target instanceof Element &&
    target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !==
      null
  )
}

/** "Trace a bike": a photo, its calibration, and the points traced on it. */
export default function TraceMode({
  initial,
  library,
  storedPhoto = null,
  active = true,
  onChange,
  onPhotoFile,
  drafts,
  onExit,
  onSend,
}: Props) {
  const [history, step] = useReducer(traceHistory, initial, startHistory)
  const project = history.present
  const dispatch = useCallback((action: TraceAction) => step({ type: 'do', action }), [])
  /** The last photo decoded, kept through undo so redoing its load shows it again. */
  const [decoded, setDecoded] = useState<{ bitmap: ImageBitmap; sha256: string } | null>(null)
  /** A replace waiting on the user to agree to lose the current trace. */
  const [pendingReplace, setPendingReplace] = useState<{
    run: () => void
    message: string
  } | null>(null)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [armed, setArmed] = useState<Armed | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [selectedVertex, setSelectedVertex] = useState<VertexRef | null>(null)
  const [heldOutlines, setHeldOutlines] = useState<MmOutline[]>([])
  const [nav, setNav] = useState<GuideNav>(START)
  const photoInput = useRef<HTMLInputElement>(null)

  // The decoded photo is freed when another replaces it or the mode unmounts.
  useEffect(() => () => decoded?.bitmap.close(), [decoded])

  useEffect(() => {
    if (!storedPhoto) return
    let cancelled = false
    createImageBitmap(storedPhoto.blob).then(
      (bitmap) => {
        if (cancelled) return bitmap.close()
        setDecoded((shown) => {
          // A photo loaded meanwhile wins.
          if (!shown) return { bitmap, sha256: storedPhoto.sha256 }
          bitmap.close()
          return shown
        })
      },
      // An undecodable stored photo is as good as none: the trace asks for the file again.
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [storedPhoto])

  // Nothing is reported until the project first changes, so a visit alone saves nothing.
  const changed = useRef(false)
  useEffect(() => {
    if (project === initial && !changed.current) return
    changed.current = true
    onChange?.(project)
  }, [project, initial, onChange])

  useEffect(() => {
    if (!active || pendingReplace) return
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || isTyping(event.target)) return
      const key = event.key.toLowerCase()
      const redo = key === 'y' || (key === 'z' && event.shiftKey)
      if (key !== 'z' && key !== 'y') return
      event.preventDefault()
      step({ type: redo ? 'redo' : 'undo' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, pendingReplace])

  /** Runs `replace` now on a trace with nothing to lose, otherwise once the user agrees. */
  const confirmReplace = (replace: () => void, message = REPLACE_TRACE) => {
    if (hasWork(project)) setPendingReplace({ run: replace, message })
    else replace()
  }

  const guide = useMemo(() => {
    const steps = guideSteps(project, nav.skipped)
    const shown = shownStep(project, nav)
    return { steps, shown, position: shown ? steps.findIndex((s) => s.id === shown.id) : -1 }
  }, [project, nav])

  const results = useMemo(() => traceResults(project), [project])
  const guess = useMemo(() => guessOutlines(project), [project])
  const targets = useMemo(() => landmarkTargets(project.geometry) ?? {}, [project.geometry])
  const names = useMemo(() => pointNames(project), [project])
  const fitted = results.fit?.ok ? results.fit.fit.points : NO_POINTS
  const { transform } = results
  const ghosts = useMemo(() => ghostPoints(project, transform), [project, transform])
  const unplaced = useMemo(() => unplacedPoints(project), [project])
  const fromTemplate = useMemo(() => templatePoints(project), [project])
  // Until they're placed, the template's points sweep where their ghosts are.
  const linkage = useMemo(() => {
    const ghostMm = Object.fromEntries(Object.entries(ghosts).map(([name, g]) => [name, g.mm]))
    return traceLinkage(project, { ...ghostMm, ...fitted })
  }, [project, ghosts, fitted])
  const leverage = useMemo(
    () =>
      linkage?.sweep.ok
        ? [
            {
              id: 'leverage',
              label: 'Leverage ratio',
              points: linkage.sweep.sweep.samples.map((s) => ({
                x: s.wheelTravel,
                y: s.leverageRatio,
              })),
            },
          ]
        : null,
    [linkage],
  )

  /** Why the trace isn't finished yet, as far as the solver can tell. */
  const problems = useMemo(
    () =>
      [
        results.calibration?.ok === false && `Calibration: ${results.calibration.error}`,
        results.fit?.ok === false && `Points: ${results.fit.error}`,
        linkage?.sweep.ok === false && `Linkage: ${linkage.sweep.error.message}`,
      ].filter((problem) => typeof problem === 'string'),
    [results, linkage],
  )

  const { photo } = project
  const image = decoded && decoded.sha256 === photo?.sha256 ? decoded.bitmap : null
  const width = photo?.width
  const height = photo?.height
  const sha = photo?.sha256
  // Only a new photo refits the view, not an edit to its URL.
  const photoSize = useMemo(
    () => (width && height && sha ? { width, height } : null),
    [width, height, sha],
  )

  const edited = editing !== null && project.outlines[editing] ? editing : null
  const editedRings = useMemo(() => {
    const outline = edited === null ? null : project.outlines[edited]
    return outline ? [outline.path, ...(outline.holes ?? [])] : null
  }, [project.outlines, edited])
  const selected =
    selectedVertex && editedRings?.[selectedVertex.ring]?.[selectedVertex.vertex]
      ? selectedVertex
      : null

  const shapes = useMemo<Shape[]>(
    () =>
      project.outlines.map((o, i) => ({
        rings: [o.path, ...(o.holes ?? [])],
        selected: i === edited,
      })),
    [project.outlines, edited],
  )

  const markers = useMemo(() => {
    const out: Marker[] = []
    for (const [name, at] of Object.entries(project.calibration.landmarks)) {
      out.push({ id: `landmark:${name}`, at, label: name, kind: 'landmark' })
    }
    // A point that is also a landmark is drawn (and dragged) as the landmark.
    const shared = new Set(
      linkedPairs(project.topology)
        .filter(([landmark]) => Object.hasOwn(project.calibration.landmarks, landmark))
        .map(([, point]) => point),
    )
    for (const [name, at] of Object.entries(project.points)) {
      if (!shared.has(name)) out.push({ id: `point:${name}`, at, label: name, kind: 'clicked' })
    }
    for (const [name, { px }] of Object.entries(ghosts)) {
      out.push({ id: `ghost:${name}`, at: px, label: name, kind: 'ghost' })
    }
    if (transform) {
      for (const [name, at] of Object.entries(project.typed)) {
        out.push({ id: `typed:${name}`, at: toPx(transform, at), label: name, kind: 'typed' })
      }
      for (const [name, at] of Object.entries(fitted)) {
        out.push({ id: `fitted:${name}`, at: toPx(transform, at), label: name, kind: 'fitted' })
      }
    }
    editedRings?.forEach((ring, r) =>
      ring.forEach((at, v) => {
        out.push({
          id: `mid:${r}:${v}`,
          at: smoothMidpoint(ring, v),
          label: '',
          kind: 'midpoint',
        })
        out.push({
          id: `vertex:${r}:${v}`,
          at,
          label: '',
          kind: 'vertex',
          selected: selected?.ring === r && selected.vertex === v,
        })
      }),
    )
    return out
  }, [
    project.calibration.landmarks,
    project.points,
    project.typed,
    project.topology,
    ghosts,
    fitted,
    transform,
    editedRings,
    selected,
  ])

  // Each click joined to where the fit moved it.
  const links = useMemo(() => {
    if (!transform) return []
    const out: [Point, Point][] = []
    for (const [name, click] of Object.entries(project.points)) {
      const at = fitted[name]
      if (!at) continue
      const moved = toPx(transform, at)
      if (Math.hypot(moved.x - click.x, moved.y - click.y) > 0.5) out.push([click, moved])
    }
    return out
  }, [project.points, fitted, transform])

  const place = (at: Point) => {
    if (!armed) return
    if (armed.kind === 'outline') {
      setArmed({ ...armed, ring: [...armed.ring, at] })
      return
    }
    const action: TraceAction =
      armed.kind === 'landmark'
        ? { type: 'placeLandmark', landmark: armed.name, at }
        : { type: 'placePoint', point: armed.name, at }
    dispatch(action)
    // Placing the bar's step moves the walkthrough on, armed for the next.
    if (armed.guided && sameTarget(armed, armFor(guide.shown))) {
      const next = traceReducer(project, action)
      const moved = nav.visiting === null ? nav : skipStep(next, nav)
      setNav(moved)
      setArmed(armFor(shownStep(next, moved)))
    } else {
      setArmed(null)
    }
  }
  /** Moves the walkthrough, arming the canvas for the step it lands on. */
  const walk = (move: (project: TraceProject, nav: GuideNav) => GuideNav) => {
    const moved = move(project, nav)
    setNav(moved)
    setEditing(null)
    setArmed(armFor(shownStep(project, moved)))
  }
  /** Grabbing a midpoint inserts a vertex there, which is dragged instead. */
  const grab = (id: string) => {
    const [kind, r, v] = id.split(':')
    if ((kind !== 'vertex' && kind !== 'mid') || edited === null || !editedRings) return id
    const ring = Number(r)
    let vertex = Number(v)
    if (kind === 'mid') {
      const at = smoothMidpoint(editedRings[ring]!, vertex)
      vertex += 1
      dispatch({ type: 'insertOutlineVertex', outline: edited, ring, index: vertex, at })
    }
    setSelectedVertex({ ring, vertex })
    return `vertex:${ring}:${vertex}`
  }
  const drag = (id: string, at: Point) => {
    const [kind, name] = id.split(/:(.*)/) as [string, string]
    if (kind === 'vertex') {
      const [ring, vertex] = name.split(':').map(Number) as [number, number]
      if (edited !== null)
        dispatch({ type: 'moveOutlineVertex', outline: edited, ring, vertex, at })
    } else if (kind === 'landmark') {
      dispatch({ type: 'placeLandmark', landmark: name as CalibrationLandmark, at })
    } else if (kind === 'point' || kind === 'ghost') {
      // A ghost dragged is placed where it's dropped.
      dispatch({ type: 'placePoint', point: name, at })
    }
  }
  /** A ghost clicked, not dragged, arms its point. */
  const tap = (id: string) => {
    const [kind, name] = id.split(/:(.*)/) as [string, string]
    if (kind === 'ghost') setArmed({ kind: 'point', name })
  }

  /** Replaces the trace; the decoded photo shows only if the new trace is of the same one. */
  const replace = (next: TraceProject) => {
    setArmed(null)
    setEditing(null)
    setHeldOutlines([])
    setNav(START)
    dispatch({ type: 'replace', project: next })
  }

  const libraryLabel = useMemo(() => {
    if (!library) return null
    const { bike, configurationId } = library
    const config = bike.configurations.find((c) => c.id === configurationId)
    return `${bike.brand} ${bike.model} ${bike.size} (${config?.label ?? configurationId})`
  }, [library])

  /** Starts the linkage on a template; from the bar, arms the walkthrough's next step. */
  const pickTemplate = (id: string, guided = false) => {
    const template = TEMPLATES.find((t) => t.id === id)
    if (!template) return
    const applied = applyTemplate(project, template)
    const apply = () => {
      dispatch({ type: 'replace', project: applied })
      if (guided) setArmed(armFor(shownStep(applied, nav)))
    }
    // A template replaces only the linkage, so there's nothing to lose until one is picked.
    if (project.topology) confirmReplace(apply, REPLACE_LINKAGE)
    else apply()
  }

  const { brand, model, size } = project.bike

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 md:h-screen dark:bg-slate-950 dark:text-slate-100 md:flex-row">
      <aside
        aria-label="Tracing controls"
        className="flex w-full shrink-0 flex-col gap-4 border-b border-slate-200 bg-white p-4 md:w-96 md:overflow-y-auto md:border-r md:border-b-0 dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Trace a bike</h2>
          <div className="flex gap-1">
            <button
              type="button"
              disabled={!canUndo(history)}
              onClick={() => step({ type: 'undo' })}
              title="Undo (Ctrl+Z)"
              className={BUTTON}
            >
              Undo
            </button>
            <button
              type="button"
              disabled={!canRedo(history)}
              onClick={() => step({ type: 'redo' })}
              title="Redo (Ctrl+Shift+Z)"
              className={BUTTON}
            >
              Redo
            </button>
          </div>
          <button
            type="button"
            onClick={onExit}
            className="rounded border border-slate-300 px-2 py-0.5 text-sm hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800"
          >
            Back to bike
          </button>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Calibrating against the {brand} {model} {size} ({project.configuration.label}) geometry.
        </p>
        {drafts}

        <section aria-labelledby="trace-photo" className="flex flex-col gap-2">
          <h3 id="trace-photo" className="font-medium">
            Photo
          </h3>
          <input
            ref={photoInput}
            type="file"
            accept="image/*"
            aria-label="Photo file"
            className={FILE_INPUT}
            onChange={async (e) => {
              const file = e.target.files?.[0]
              if (!file) return
              try {
                const loaded = await readPhoto(file)
                setDecoded({ bitmap: loaded.image, sha256: loaded.meta.sha256 })
                setPhotoError(null)
                onPhotoFile?.(file, loaded.meta.sha256)
                const held = pendingOutlines(project)
                if (held.length > 0) setHeldOutlines(held)
                dispatch({ type: 'setPhoto', photo: { ...loaded.meta, url: photo?.url ?? null } })
              } catch (error) {
                setPhotoError(`Could not read the photo: ${(error as Error).message}`)
              }
            }}
          />
          <p className="text-xs text-slate-500 dark:text-slate-400">
            The photo stays in this browser.
          </p>
          {photoError && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-400">
              {photoError}
            </p>
          )}
          {photo && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-2 text-sm">
              <dt>File</dt>
              <dd className="break-all">{photo.filename}</dd>
              <dt>Size</dt>
              <dd className="tabular-nums">
                {photo.width} × {photo.height} px
              </dd>
              <dt>SHA-256</dt>
              <dd>
                <code className="text-xs break-all">{photo.sha256}</code>
              </dd>
              <dt>
                <label htmlFor="trace-photo-url">Source URL</label>
              </dt>
              <dd>
                <CheckedText
                  id="trace-photo-url"
                  type="url"
                  value={photo.url ?? ''}
                  placeholder="https://…"
                  valid={urlOrEmpty}
                  hint="A full URL, starting https://"
                  onChange={(url) => dispatch({ type: 'setPhotoUrl', url: url.trim() || null })}
                />
              </dd>
            </dl>
          )}
          {heldOutlines.length > 0 && photo && (
            <div className="flex flex-col gap-1 rounded border border-amber-300 bg-amber-50 p-2 dark:border-amber-700 dark:bg-amber-950 text-sm">
              <p>
                {heldOutlines.length} outline{heldOutlines.length === 1 ? '' : 's'} from the opened
                trace will be placed on the photo once it is calibrated. Its points are now typed.
              </p>
              <button
                type="button"
                disabled={!results.calibration?.ok || !transform}
                onClick={() => {
                  if (!transform) return
                  dispatch({
                    type: 'placeOutlines',
                    outlines: outlinesOnPhoto(heldOutlines, transform),
                  })
                  setHeldOutlines([])
                }}
                className="self-start rounded border border-slate-300 bg-white px-2 py-0.5 enabled:hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-900 dark:enabled:hover:bg-slate-800"
              >
                Place outlines on the photo
              </button>
            </div>
          )}
          {photo && !image && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Load {photo.filename} again to see it; the trace is kept.
            </p>
          )}
        </section>

        <CalibrationPanel
          project={project}
          targets={targets}
          result={results.calibration}
          armed={armed?.kind === 'landmark' ? armed.name : null}
          onArm={(name) => setArmed(name && { kind: 'landmark', name })}
          onRemove={(landmark) => dispatch({ type: 'removeLandmark', landmark })}
          onDimension={(dimension, length) => dispatch({ type: 'setDimension', dimension, length })}
        />
        <PointsPanel
          project={project}
          template={projectTemplate(project)}
          names={names}
          fromTemplate={fromTemplate}
          unplaced={unplaced}
          ghosts={ghosts}
          fitted={fitted}
          armed={armed?.kind === 'point' ? armed.name : null}
          onArm={(name) => setArmed(name === null ? null : { kind: 'point', name })}
          onRemove={(point) => dispatch({ type: 'removePoint', point })}
          onTyped={(point, at) => dispatch({ type: 'setTyped', point, at })}
          onProvenance={(point, provenance) =>
            dispatch({ type: 'setProvenance', point, provenance })
          }
        />
        <ConstraintsPanel
          constraints={project.constraints}
          residuals={results.fit?.ok ? results.fit.fit.constraints : null}
          names={names}
          onAdd={(constraint) => dispatch({ type: 'addConstraint', constraint })}
          onRemove={(index) => dispatch({ type: 'removeConstraint', index })}
        />
        {results.fit && !results.fit.ok && (
          <p className="text-sm text-amber-700 dark:text-amber-400">{results.fit.error}</p>
        )}
        <TopologyPanel
          topology={project.topology}
          names={names}
          linkage={linkage}
          onTemplate={pickTemplate}
          onChange={(topology) => dispatch({ type: 'setTopology', topology })}
        />
        <OutlinesPanel
          bodies={project.topology?.bodies.map((b) => b.id) ?? null}
          outlines={project.outlines}
          draft={
            armed?.kind === 'outline'
              ? { body: armed.body, outline: armed.outline, vertices: armed.ring.length }
              : null
          }
          editing={edited}
          canDeleteVertex={!!selected && (editedRings?.[selected.ring]?.length ?? 0) > MIN_RING}
          guessBlocked={guess.ok ? null : guess.reason}
          onGuess={() => {
            if (guess.ok) dispatch({ type: 'placeOutlines', outlines: guess.outlines })
          }}
          onDraw={(body) => {
            setEditing(null)
            setArmed({ kind: 'outline', body, outline: null, ring: [] })
          }}
          onAddHole={(outline) => {
            setEditing(null)
            const body = project.outlines[outline]?.body
            if (body) setArmed({ kind: 'outline', body, outline, ring: [] })
          }}
          onFinish={() => {
            if (armed?.kind !== 'outline') return
            if (armed.outline === null) {
              dispatch({ type: 'addOutline', body: armed.body, path: armed.ring })
            } else {
              dispatch({ type: 'addHole', outline: armed.outline, ring: armed.ring })
            }
            setArmed(null)
          }}
          onCancel={() => setArmed(null)}
          onEdit={(outline) => {
            setEditing(outline)
            setSelectedVertex(null)
          }}
          onRemove={(outline) => {
            dispatch({ type: 'removeOutline', outline })
            setEditing(null)
          }}
          onRemoveHole={(outline, hole) => {
            dispatch({ type: 'removeHole', outline, hole })
            setSelectedVertex(null)
          }}
          onDeleteVertex={() => {
            if (edited === null || !selected) return
            dispatch({ type: 'removeOutlineVertex', outline: edited, ...selected })
            setSelectedVertex(null)
          }}
        />
        <GeometryPanel
          bike={project.bike}
          configuration={project.configuration}
          geometry={project.geometry}
          onBike={(bike) => dispatch({ type: 'setBike', bike })}
          onConfiguration={(configuration) => dispatch({ type: 'setConfiguration', configuration })}
          onGeometry={(geometry) => dispatch({ type: 'setGeometry', geometry })}
          photographed={project.calibration.geometry ?? null}
          onApplyTable={(geometry, size, photographed) => {
            step({ type: 'beginGroup' })
            dispatch({ type: 'setGeometry', geometry })
            dispatch({ type: 'setBike', bike: { ...project.bike, size } })
            dispatch({ type: 'setPhotographed', geometry: photographed })
            step({ type: 'endGroup' })
          }}
          onClearPhotographed={() => dispatch({ type: 'setPhotographed', geometry: null })}
        />
        <FilePanel
          project={project}
          library={
            library && libraryLabel
              ? {
                  label: libraryLabel,
                  open: () => {
                    const opened = importBike(library.bike, library.configurationId)
                    if (!opened.ok) return opened.errors
                    replace(opened.project)
                    return null
                  },
                }
              : null
          }
          problems={problems}
          unplaced={unplaced}
          onPlace={(point) => setArmed({ kind: 'point', name: point })}
          onImport={replace}
          onSend={onSend}
          confirmReplace={confirmReplace}
        />
      </aside>
      <main className="flex min-h-[60vh] flex-1 flex-col gap-4 p-4 md:min-h-0">
        <GuideBar
          step={guide.shown}
          position={guide.position + 1}
          total={guide.steps.length}
          armed={sameTarget(armed, armFor(guide.shown))}
          template={projectTemplate(project)}
          canBack={guide.position !== 0}
          onArm={() => {
            const next = armFor(guide.shown)
            setEditing(null)
            setArmed(sameTarget(armed, next) ? null : next)
          }}
          onPhoto={() => photoInput.current?.click()}
          onTemplate={(id) => pickTemplate(id, true)}
          onSkip={() => walk(skipStep)}
          onBack={() => walk(backStep)}
        />
        <div className="flex min-h-[50vh] flex-1 md:min-h-0">
          <TraceCanvas
            image={image}
            photoSize={photoSize}
            markers={markers}
            links={links}
            shapes={shapes}
            draft={armed?.kind === 'outline' ? armed.ring : null}
            armed={
              armed?.kind === 'outline'
                ? `${armed.outline === null ? `${armed.body} outline` : 'hole'} vertices`
                : (armed?.name ?? null)
            }
            placeOnly={armed?.kind === 'outline'}
            onPlace={place}
            onGrab={grab}
            onDrag={drag}
            onTap={tap}
            onDragStart={() => step({ type: 'beginGroup' })}
            onDragEnd={() => step({ type: 'endGroup' })}
          />
        </div>
        {leverage && (
          <section aria-label="Live leverage" className="max-w-xl shrink-0">
            <Chart
              title="Leverage ratio"
              xLabel="Rear wheel travel (mm)"
              yLabel="Leverage ratio (wheel / shock)"
              series={leverage}
            />
          </section>
        )}
      </main>
      {pendingReplace && (
        <ConfirmDialog
          title="Replace the trace?"
          message={pendingReplace.message}
          confirmLabel="Replace"
          onCancel={() => setPendingReplace(null)}
          onConfirm={() => {
            setPendingReplace(null)
            pendingReplace.run()
          }}
        />
      )}
    </div>
  )
}
