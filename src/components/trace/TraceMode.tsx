import { useEffect, useMemo, useReducer, useState } from 'react'
import { smoothMidpoint } from '../../drawing/draw'
import type { Point } from '../../geometry/solve'
import type { BikeFile } from '../../library/bikeSchema'
import { applyTemplate, importBike } from '../../tracing/convert'
import { landmarkTargets, toPx } from '../../tracing/fit'
import { guessOutlines } from '../../tracing/guess'
import { readPhoto } from '../../tracing/photo'
import {
  MIN_RING,
  outlinesOnPhoto,
  pendingOutlines,
  pointNames,
  type MmOutline,
  traceLinkage,
  traceReducer,
  traceResults,
} from '../../tracing/session'
import { TEMPLATES } from '../../tracing/templates'
import type { CalibrationLandmark, TraceProject } from '../../tracing/traceSchema'
import Chart from '../Chart'
import CalibrationPanel from './CalibrationPanel'
import FilePanel from './FilePanel'
import GeometryPanel from './GeometryPanel'
import OutlinesPanel from './OutlinesPanel'
import ConstraintsPanel from './ConstraintsPanel'
import { FIELD } from './format'
import PointsPanel from './PointsPanel'
import TopologyPanel from './TopologyPanel'
import TraceCanvas, { type Marker, type Shape } from './TraceCanvas'

type Armed =
  | { kind: 'landmark'; name: CalibrationLandmark }
  | { kind: 'point'; name: string }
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
  onExit: () => void
  /** Takes the exported trace to the main view as a loaded bike. */
  onSend: (bike: BikeFile) => void
}

const NO_POINTS: Readonly<Record<string, Point>> = {}

/** "Trace a bike": a photo, its calibration, and the points traced on it. */
export default function TraceMode({ initial, library, onExit, onSend }: Props) {
  const [project, dispatch] = useReducer(traceReducer, initial)
  const [image, setImage] = useState<ImageBitmap | null>(null)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [armed, setArmed] = useState<Armed | null>(null)
  const [templateError, setTemplateError] = useState<string | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [selectedVertex, setSelectedVertex] = useState<VertexRef | null>(null)
  const [heldOutlines, setHeldOutlines] = useState<MmOutline[]>([])

  // The decoded photo is freed when another replaces it or the mode unmounts.
  useEffect(() => () => image?.close(), [image])

  const results = useMemo(() => traceResults(project), [project])
  const guess = useMemo(() => guessOutlines(project), [project])
  const targets = useMemo(() => landmarkTargets(project.geometry) ?? {}, [project.geometry])
  const names = useMemo(() => pointNames(project), [project])
  const fitted = results.fit?.ok ? results.fit.fit.points : NO_POINTS
  const { transform } = results
  const linkage = useMemo(() => traceLinkage(project, fitted), [project, fitted])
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

  const { photo } = project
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
    for (const [name, at] of Object.entries(project.points)) {
      out.push({ id: `point:${name}`, at, label: name, kind: 'clicked' })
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
    if (armed.kind === 'landmark') dispatch({ type: 'placeLandmark', landmark: armed.name, at })
    else dispatch({ type: 'placePoint', point: armed.name, at })
    setArmed(null)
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
    } else if (kind === 'point') {
      dispatch({ type: 'placePoint', point: name, at })
    }
  }

  /** Replaces the trace; the decoded photo goes unless the new trace is of the same one. */
  const replace = (next: TraceProject) => {
    if (next.photo?.sha256 !== project.photo?.sha256) setImage(null)
    setArmed(null)
    setEditing(null)
    setTemplateError(null)
    setHeldOutlines([])
    dispatch({ type: 'replace', project: next })
  }

  const libraryLabel = useMemo(() => {
    if (!library) return null
    const { bike, configurationId } = library
    const config = bike.configurations.find((c) => c.id === configurationId)
    return `${bike.brand} ${bike.model} ${bike.size} (${config?.label ?? configurationId})`
  }, [library])

  const pickTemplate = (id: string) => {
    const template = TEMPLATES.find((t) => t.id === id)
    if (!template) return
    const applied = applyTemplate(project, template)
    if (applied.ok) dispatch({ type: 'replace', project: applied.project })
    setTemplateError(applied.ok ? null : applied.error)
  }

  const { brand, model, size } = project.bike

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900 md:h-screen md:flex-row">
      <aside
        aria-label="Tracing controls"
        className="flex w-full shrink-0 flex-col gap-4 border-b border-slate-200 bg-white p-4 md:w-96 md:overflow-y-auto md:border-r md:border-b-0"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Trace a bike</h2>
          <button
            type="button"
            onClick={onExit}
            className="rounded border border-slate-300 px-2 py-0.5 text-sm hover:bg-slate-100"
          >
            Back to bike
          </button>
        </div>
        <p className="text-xs text-slate-500">
          Calibrating against the {brand} {model} {size} ({project.configuration.label}) geometry.
        </p>

        <section aria-labelledby="trace-photo" className="flex flex-col gap-2">
          <h3 id="trace-photo" className="font-medium">
            Photo
          </h3>
          <input
            type="file"
            accept="image/*"
            aria-label="Photo file"
            className="text-sm"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              if (!file) return
              try {
                const loaded = await readPhoto(file)
                setImage(loaded.image)
                setPhotoError(null)
                const held = pendingOutlines(project)
                if (held.length > 0) setHeldOutlines(held)
                dispatch({ type: 'setPhoto', photo: { ...loaded.meta, url: photo?.url ?? null } })
              } catch (error) {
                setPhotoError(`Could not read the photo: ${(error as Error).message}`)
              }
            }}
          />
          <p className="text-xs text-slate-500">The photo stays in this browser tab.</p>
          {photoError && (
            <p role="alert" className="text-sm text-red-700">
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
                <input
                  id="trace-photo-url"
                  type="url"
                  value={photo.url ?? ''}
                  placeholder="https://…"
                  onChange={(e) =>
                    dispatch({ type: 'setPhotoUrl', url: e.target.value.trim() || null })
                  }
                  className={FIELD}
                />
              </dd>
            </dl>
          )}
          {heldOutlines.length > 0 && (
            <div className="flex flex-col gap-1 rounded border border-amber-300 bg-amber-50 p-2 text-sm">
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
                className="self-start rounded border border-slate-300 bg-white px-2 py-0.5 enabled:hover:bg-slate-100 disabled:opacity-50"
              >
                Place outlines on the photo
              </button>
            </div>
          )}
          {photo && !image && (
            <p className="text-xs text-amber-700">
              Load {photo.filename} again to see it; the trace is kept.
            </p>
          )}
        </section>

        <CalibrationPanel
          calibration={project.calibration}
          targets={targets}
          result={results.calibration}
          armed={armed?.kind === 'landmark' ? armed.name : null}
          onArm={(name) => setArmed(name && { kind: 'landmark', name })}
          onRemove={(landmark) => dispatch({ type: 'removeLandmark', landmark })}
          onDimension={(dimension, length) => dispatch({ type: 'setDimension', dimension, length })}
        />
        <PointsPanel
          project={project}
          names={names}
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
          <p className="text-sm text-amber-700">{results.fit.error}</p>
        )}
        <TopologyPanel
          topology={project.topology}
          names={names}
          linkage={linkage}
          templateError={templateError}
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
          onImport={replace}
          onSend={onSend}
        />
      </aside>
      <main className="flex min-h-[60vh] flex-1 flex-col gap-4 p-4 md:min-h-0">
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
    </div>
  )
}
