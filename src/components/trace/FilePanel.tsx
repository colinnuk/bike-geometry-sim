import { useState } from 'react'
import { exportBike, importFile } from '../../tracing/convert'
import { parseTraceProject, type TraceProject } from '../../tracing/traceSchema'
import { downloadJson } from './download'
import { BUTTON, FILE_INPUT } from './format'

interface Props {
  project: TraceProject
  /** The bike the main view has selected, offered as a starting point. */
  library: { label: string; open: () => string[] | null } | null
  /** What the solver can't do with the trace yet, warned of on saving it. */
  problems: readonly string[]
  /** The template's points still to place, which block the bike file. */
  unplaced: readonly string[]
  /** Arms a point to place. */
  onPlace: (point: string) => void
  onImport: (project: TraceProject) => void
  /** Runs `replace` once the user agrees to lose the current trace (at once if there's nothing to lose). */
  confirmReplace: (replace: () => void) => void
}

type Status =
  | { kind: 'exported'; warnings: string[] }
  | { kind: 'savedProject'; warnings: string[] }
  | { kind: 'failed'; errors: string[]; warnings: string[]; unplaced?: string[] }
  | { kind: 'opened'; message: string }

/** Saving the trace as a bike file or a tracing project, and opening either to resume. */
export default function FilePanel({
  project,
  library,
  problems,
  unplaced,
  onPlace,
  onImport,
  confirmReplace,
}: Props) {
  const [status, setStatus] = useState<Status | null>(null)
  const { size } = project.bike

  const exportBikeFile = () => {
    const result = exportBike(project)
    if (!result.ok) {
      setStatus({
        kind: 'failed',
        errors: result.errors,
        warnings: result.warnings,
        unplaced: result.unplaced,
      })
      return
    }
    downloadJson(`${size}.json`, result.bike)
    setStatus({ kind: 'exported', warnings: result.warnings })
  }

  // Work in progress is always saved; what's unfinished or invalid is listed to fix.
  const exportProject = () => {
    const checked = parseTraceProject(project)
    downloadJson(`${size}.trace.json`, project)
    setStatus({
      kind: 'savedProject',
      warnings: [...(checked.ok ? [] : checked.errors), ...problems],
    })
  }

  const open = async (file: File) => {
    let json: unknown
    try {
      json = JSON.parse(await file.text())
    } catch {
      setStatus({ kind: 'failed', errors: [`${file.name} isn't valid JSON`], warnings: [] })
      return
    }
    const opened = importFile(json)
    if (!opened.ok) {
      setStatus({ kind: 'failed', errors: opened.errors, warnings: [] })
      return
    }
    confirmReplace(() => {
      onImport(opened.project)
      setStatus({
        kind: 'opened',
        message:
          opened.kind === 'trace'
            ? `Opened the tracing project ${file.name}.`
            : `Opened the bike file ${file.name}: every point typed, no photo.`,
      })
    })
  }

  const warnings = status && status.kind !== 'opened' ? status.warnings : []

  return (
    <section aria-labelledby="trace-file" className="flex flex-col gap-2">
      <h3 id="trace-file" className="font-medium">
        Export and import
      </h3>
      <div className="flex flex-wrap gap-1">
        <button type="button" onClick={exportBikeFile} className={BUTTON}>
          Export bike file
        </button>
        <button type="button" onClick={exportProject} className={BUTTON}>
          Export tracing project
        </button>
      </div>
      <label className="flex flex-col gap-1 text-sm">
        Open a bike file or tracing project
        <input
          type="file"
          accept=".json,application/json"
          aria-label="Import file"
          className={FILE_INPUT}
          onChange={async (e) => {
            const input = e.target
            const file = input.files?.[0]
            if (file) await open(file)
            input.value = ''
          }}
        />
      </label>
      {library && (
        <button
          type="button"
          onClick={() =>
            confirmReplace(() => {
              const errors = library.open()
              setStatus(
                errors
                  ? { kind: 'failed', errors, warnings: [] }
                  : { kind: 'opened', message: `Opened ${library.label}: every point typed.` },
              )
            })
          }
          className={`${BUTTON} text-left`}
        >
          Open {library.label} from the library
        </button>
      )}
      <p className="text-xs text-slate-500">
        Opening replaces the trace (Undo brings it back). A bike file opens with every point typed
        and no photo.
      </p>

      {status?.kind === 'exported' && <p className="text-sm text-green-700">Bike file exported.</p>}
      {status?.kind === 'savedProject' && (
        <p className="text-sm text-green-700">
          Tracing project exported{status.warnings.length > 0 ? ', with what is left to fix:' : '.'}
        </p>
      )}
      {status?.kind === 'opened' && <p className="text-sm text-green-700">{status.message}</p>}
      {status?.kind === 'failed' && (
        <ul role="alert" className="list-disc pl-5 text-sm text-red-700">
          {status.errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}
      {status?.kind === 'failed' && status.unplaced && unplaced.length > 0 && (
        <button
          type="button"
          onClick={() => onPlace(unplaced[0]!)}
          className={`${BUTTON} self-start`}
        >
          Place next
        </button>
      )}
      {warnings.length > 0 && (
        <ul aria-label="Export warnings" className="list-disc pl-5 text-sm text-amber-800">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
    </section>
  )
}
