import { useState } from 'react'
import type { BikeFile } from '../../library/bikeSchema'
import { exportBike, importFile } from '../../tracing/convert'
import { parseTraceProject, type TraceProject } from '../../tracing/traceSchema'
import { downloadJson } from './download'
import { BUTTON } from './format'

interface Props {
  project: TraceProject
  /** The bike the main view has selected, offered as a starting point. */
  library: { label: string; open: () => string[] | null } | null
  onImport: (project: TraceProject) => void
  /** Takes the exported bike to the main view. */
  onSend: (bike: BikeFile) => void
}

type Status =
  | { kind: 'exported' | 'sent'; warnings: string[] }
  | { kind: 'failed'; errors: string[]; warnings: string[] }
  | { kind: 'opened'; message: string }

/** Saving the trace as a bike file or a tracing project, and opening either to resume. */
export default function FilePanel({ project, library, onImport, onSend }: Props) {
  const [status, setStatus] = useState<Status | null>(null)
  const { size } = project.bike

  /** Exports the trace, listing why it can't be; then hands the bike on. */
  const exportThen = (then: (bike: BikeFile) => void, done: 'exported' | 'sent') => {
    const result = exportBike(project)
    if (!result.ok) {
      setStatus({ kind: 'failed', errors: result.errors, warnings: result.warnings })
      return
    }
    setStatus({ kind: done, warnings: result.warnings })
    then(result.bike)
  }
  const exportBikeFile = () => exportThen((bike) => downloadJson(`${size}.json`, bike), 'exported')
  // The warnings stay listed for when the trace is opened again.
  const send = () => exportThen(onSend, 'sent')

  const exportProject = () => {
    // A project that wouldn't reopen isn't saved; the errors say what to fix.
    const checked = parseTraceProject(project)
    if (!checked.ok) {
      setStatus({ kind: 'failed', errors: checked.errors, warnings: [] })
      return
    }
    downloadJson(`${size}.trace.json`, project)
    setStatus(null)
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
    onImport(opened.project)
    setStatus({
      kind: 'opened',
      message:
        opened.kind === 'trace'
          ? `Opened the tracing project ${file.name}.`
          : `Opened the bike file ${file.name}: every point typed, no photo.`,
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
        <button type="button" onClick={send} className={BUTTON}>
          Send to main view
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
          className="text-sm"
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
          onClick={() => {
            const errors = library.open()
            setStatus(
              errors
                ? { kind: 'failed', errors, warnings: [] }
                : { kind: 'opened', message: `Opened ${library.label}: every point typed.` },
            )
          }}
          className={`${BUTTON} text-left`}
        >
          Open {library.label} from the library
        </button>
      )}
      <p className="text-xs text-slate-500">
        Opening replaces the trace. A bike file opens with every point typed and no photo.
      </p>

      {status?.kind === 'exported' && <p className="text-sm text-green-700">Bike file exported.</p>}
      {status?.kind === 'sent' && (
        <p className="text-sm text-green-700">Sent to the main view, under Loaded bikes.</p>
      )}
      {status?.kind === 'opened' && <p className="text-sm text-green-700">{status.message}</p>}
      {status?.kind === 'failed' && (
        <ul role="alert" className="list-disc pl-5 text-sm text-red-700">
          {status.errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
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
