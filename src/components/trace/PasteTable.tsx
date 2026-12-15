import { useState } from 'react'
import { FIELDS } from '../../editing/fields'
import {
  applyGeometryTable,
  columnLabel,
  editCell,
  parseGeometryTable,
  parseRims,
  type GeometryTable,
  type TableField,
} from '../../tracing/geometryTable'
import type { TraceProject } from '../../tracing/traceSchema'
import { BUTTON, FIELD } from './format'

type Geometry = TraceProject['geometry']
type Photographed = NonNullable<TraceProject['calibration']['geometry']>

const FIELD_NAMES: Record<TableField, string> = {
  reach: FIELDS.reach.label,
  stack: FIELDS.stack.label,
  headAngle: FIELDS.headAngle.label,
  seatAngle: FIELDS.seatAngle.label,
  seatTubeLength: FIELDS.seatTubeLength.label,
  chainstayLength: FIELDS.chainstayLength.label,
  bbDrop: FIELDS.bbDrop.label,
  headTubeLength: FIELDS.headTubeLength.label,
  axleToCrown: FIELDS.axleToCrown.label,
  wheelbase: 'Published wheelbase',
  effectiveTopTube: 'Published effective top tube',
  frontCentre: 'Published front centre',
  bbHeight: 'Published BB height',
  travel: 'Fork travel (front)',
  rims: 'Rims',
}

interface Props {
  geometry: Geometry
  /** The size being traced, to start on its column. */
  size: string
  /** `photographed` is null when the photo shows the traced column. */
  onApply: (geometry: Geometry, size: string, photographed: Photographed | null) => void
}

/**
 * "Paste geometry table": a manufacturer's table pasted from its website,
 * previewed as an editable grid until a column is applied.
 */
export default function PasteTable({ geometry, size, onApply }: Props) {
  const [text, setText] = useState('')
  const [table, setTable] = useState<GeometryTable | null>(null)
  const [column, setColumn] = useState(0)
  /** Null: the photo shows the traced column. */
  const [photoColumn, setPhotoColumn] = useState<number | null>(null)
  /** `row:column` of each cell typed over. */
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set())

  const read = (pasted: string) => {
    setText(pasted)
    const parsed = parseGeometryTable(pasted)
    const found = parsed && parsed.rows.some((r) => r.field) ? parsed : null
    setTable(found)
    setPhotoColumn(null)
    setEdited(new Set())
    if (found) setColumn(Math.max(0, startColumn(found, size, geometry)))
  }
  const close = () => {
    setText('')
    setTable(null)
  }

  return (
    <div className="flex flex-col gap-1 text-sm">
      <label className="flex flex-col gap-1">
        <span>Paste geometry table</span>
        <textarea
          aria-label="Paste geometry table"
          value={text}
          onChange={(e) => read(e.target.value)}
          rows={table ? 2 : 3}
          placeholder="Copy the geometry table from the manufacturer's website and paste it here"
          className={FIELD}
        />
      </label>
      {text.trim() && !table && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          No geometry table found in the pasted text.
        </p>
      )}
      {table && (
        <>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Highlighted rows had merged cells: check them against the website. Any cell can be
            corrected.
          </p>
          <div className="overflow-x-auto">
            <table aria-label="Pasted geometry table" className="text-xs tabular-nums">
              <thead>
                <tr>
                  <th className="px-1 text-left">Field</th>
                  {table.columns.map((_, i) => (
                    <th key={i} className="px-1 text-right whitespace-nowrap">
                      {columnLabel(table, i)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.map(
                  (row, r) =>
                    row.field && (
                      <tr
                        key={r}
                        className={row.uncertain ? 'bg-amber-100 dark:bg-amber-900' : undefined}
                      >
                        <th scope="row" title={row.label} className="px-1 text-left font-normal">
                          {FIELD_NAMES[row.field]}
                          {row.uncertain && (
                            <span className="ml-1 text-amber-700 dark:text-amber-400">check</span>
                          )}
                          {row.cells.some((_, c) => edited.has(`${r}:${c}`)) && (
                            <span className="ml-1 text-blue-700 dark:text-blue-300">edited</span>
                          )}
                        </th>
                        {row.cells.map((cell, c) => (
                          <td
                            key={c}
                            className={`px-0.5 ${c === column ? 'bg-blue-50 dark:bg-blue-950' : ''}`}
                          >
                            <input
                              type="text"
                              aria-label={`${FIELD_NAMES[row.field!]}, ${columnLabel(table, c)}`}
                              value={cell ?? ''}
                              placeholder="—"
                              onChange={(e) => {
                                setTable(editCell(table, r, c, e.target.value))
                                setEdited(new Set(edited).add(`${r}:${c}`))
                              }}
                              className={`w-14 rounded border px-1 text-right ${
                                edited.has(`${r}:${c}`)
                                  ? 'border-blue-400 font-semibold dark:border-blue-500'
                                  : 'border-transparent bg-transparent'
                              }`}
                            />
                          </td>
                        ))}
                      </tr>
                    ),
                )}
              </tbody>
            </table>
          </div>
          {table.unused.length > 0 && (
            <div className="text-xs text-slate-500 dark:text-slate-400">
              <span>Not used:</span>
              <ul aria-label="Not used" className="ml-4 list-disc">
                {table.unused.map((label) => (
                  <li key={label}>{label}</li>
                ))}
              </ul>
            </div>
          )}
          <label className="flex items-center gap-2">
            <span>Tracing column</span>
            <select
              aria-label="Tracing column"
              value={column}
              onChange={(e) => setColumn(Number(e.target.value))}
              className={FIELD}
            >
              {table.columns.map((_, i) => (
                <option key={i} value={i}>
                  {columnLabel(table, i)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span>Photo shows</span>
            <select
              aria-label="Photo shows"
              value={photoColumn ?? ''}
              onChange={(e) =>
                setPhotoColumn(e.target.value === '' ? null : Number(e.target.value))
              }
              className={FIELD}
            >
              <option value="">Same as tracing</option>
              {table.columns.map((_, i) => (
                <option key={i} value={i}>
                  {columnLabel(table, i)}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              className={BUTTON}
              onClick={() => {
                const applied = applyGeometryTable(geometry, table, column, photoColumn)
                onApply(applied.geometry, applied.size, applied.photographed)
                close()
              }}
            >
              Apply table
            </button>
            <button type="button" className={BUTTON} onClick={close}>
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  )
}

/** The column for the size being traced, on its rear rim if the size has several; −1 if none. */
function startColumn(table: GeometryTable, size: string, geometry: Geometry): number {
  const rim = geometry.wheels.rear.rim
  const sized = table.columns.flatMap((c, i) =>
    c.size.toLowerCase() === size.trim().toLowerCase() ? [i] : [],
  )
  return sized.find((i) => parseRims(table.columns[i]!.wheel)?.rear === rim) ?? sized[0] ?? -1
}
