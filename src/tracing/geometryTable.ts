/**
 * A manufacturer's geometry table, pasted as copied from a website, and what
 * applying one of its columns does to a trace's geometry. Pure.
 *
 * Copying an HTML table gives tab-separated rows, except that a merged cell's
 * value lands on a line of its own; which columns it covered is lost, so it's
 * worked out here as well as it can be and the row flagged uncertain.
 */

import type { Rim } from '../geometry/solve'
import type { TraceProject } from './traceSchema'

type Geometry = TraceProject['geometry']
type Photographed = NonNullable<TraceProject['calibration']['geometry']>

/** Where a row's values go. `rims` sets both wheels; `travel` is the fork's. */
export type TableField =
  | 'reach'
  | 'stack'
  | 'headAngle'
  | 'seatAngle'
  | 'seatTubeLength'
  | 'chainstayLength'
  | 'bbDrop'
  | 'headTubeLength'
  | 'wheelbase'
  | 'effectiveTopTube'
  | 'frontCentre'
  | 'bbHeight'
  | 'axleToCrown'
  | 'travel'
  | 'rims'

export interface TableColumn {
  size: string
  /** As the table gives it, e.g. `29"`; null without a Wheel Size row. */
  wheel: string | null
}

export interface TableRow {
  /** As pasted, its label cells joined with a space. */
  label: string
  /** Null for a row the app doesn't use. */
  field: TableField | null
  /** One per column; null where the paste left it empty. BB drop is already positive-down. */
  cells: (string | null)[]
  /** Merged cells were expanded by guesswork: check it against the source. */
  uncertain: boolean
}

export interface GeometryTable {
  columns: TableColumn[]
  rows: TableRow[]
  /** Labels of what was pasted but isn't used. */
  unused: string[]
}

/** Abbreviations, matched against a whole label cell. */
const ABBREVIATIONS: Record<string, TableField> = {
  reach: 'reach',
  stack: 'stack',
  hta: 'headAngle',
  sta: 'seatAngle',
  st: 'seatTubeLength',
  rc: 'chainstayLength',
  cs: 'chainstayLength',
  bb: 'bbDrop',
  ht: 'headTubeLength',
  wb: 'wheelbase',
  htt: 'effectiveTopTube',
  ett: 'effectiveTopTube',
  fc: 'frontCentre',
  bbh: 'bbHeight',
  fl: 'axleToCrown',
}

/** Names, matched within the whole label; the first match wins, so angles come before lengths. */
const NAMES: [RegExp, TableField][] = [
  [/head (tube )?angle/, 'headAngle'],
  [/seat (tube )?angle/, 'seatAngle'],
  [/seat tube/, 'seatTubeLength'],
  [/head tube/, 'headTubeLength'],
  [/chain ?stay|rear cent(re|er)/, 'chainstayLength'],
  [/(bottom bracket|bb) height/, 'bbHeight'],
  [/\b(rise|drop)\b/, 'bbDrop'],
  [/wheel ?base/, 'wheelbase'],
  [/top tube/, 'effectiveTopTube'],
  [/front cent(re|er)/, 'frontCentre'],
  [/fork length|axle.to.crown/, 'axleToCrown'],
  [/wheel size/, 'rims'],
  [/^(?!rear).*travel/, 'travel'],
  [/\breach\b/, 'reach'],
  [/\bstack\b/, 'stack'],
]

/** The field a row's label cells name, if any. */
function fieldFor(labels: readonly string[]): TableField | null {
  for (const cell of labels) {
    const field = ABBREVIATIONS[cell.toLowerCase()]
    if (field) return field
  }
  const label = labels.join(' ').toLowerCase()
  return NAMES.find(([pattern]) => pattern.test(label))?.[1] ?? null
}

/** A cell holding a value rather than a label: it starts with a number, or stands in for a missing one. */
const isValue = (cell: string) => /^[-−+]?\.?\d|^([-–—?]|n\/?a)$/i.test(cell)

/** A value: inline among others on its line, or alone on its line (a merged cell). */
interface Value {
  text: string
  alone: boolean
}

interface RawRow {
  labels: string[]
  values: Value[]
}

/** The table in pasted text, or null if there's no header line of sizes. */
export function parseGeometryTable(text: string): GeometryTable | null {
  const lines = text.split(/\r?\n/).map((line) => line.split('\t').map((c) => c.trim()))
  const headerAt = lines.findIndex((cells) => cells.filter(Boolean).length >= 2)
  if (headerAt < 0) return null
  const header = lines[headerAt]!.filter(Boolean)
  // A leading "Size" cell labels the header rather than being one.
  if (/size/i.test(header[0] ?? '')) header.shift()
  const sizes = header
  if (sizes.length === 0) return null

  const raw: RawRow[] = []
  for (const cells of lines.slice(headerAt + 1)) {
    const filled = cells.filter(Boolean)
    if (filled.length === 0) continue
    const labelCount = filled.findIndex(isValue)
    const labels = labelCount < 0 ? filled : filled.slice(0, labelCount)
    const values = labelCount < 0 ? [] : filled.slice(labelCount)
    if (labels.length > 0) {
      raw.push({ labels, values: values.map((text) => ({ text, alone: false })) })
    } else {
      // A line of values carries on the row above.
      raw.at(-1)?.values.push(...values.map((text) => ({ text, alone: values.length === 1 })))
    }
  }

  const wheelRow = raw.find((r) => fieldFor(r.labels) === 'rims')
  const wheels = wheelRow ? expand(wheelRow.values, sizes, false).cells : null
  const columns = sizes.map((size, i) => ({ size, wheel: wheels?.[i] ?? null }))

  const rows: TableRow[] = []
  const unused: string[] = []
  const seen = new Set<TableField>()
  for (const r of raw) {
    const label = r.labels.join(' ')
    let field = fieldFor(r.labels)
    // A second row for the same field would be ambiguous; the first one counts.
    if (field && seen.has(field)) field = null
    if (field) seen.add(field)
    const { cells, uncertain } = expand(r.values, sizes, wheelRow !== undefined)
    rows.push({
      label,
      field,
      cells: field === 'bbDrop' ? cells.map((c) => c && toDrop(c, label)) : cells,
      uncertain,
    })
    if (!field) unused.push(label)
    else if (field === 'travel' && cells.some((c) => c?.includes('/'))) {
      unused.push(`${label}: rear`)
    }
  }
  return { columns, rows, unused }
}

/**
 * Spreads a row's values over the columns: as they are when there's one per
 * column; otherwise as merged cells, which is only a guess.
 */
function expand(
  values: readonly Value[],
  sizes: readonly string[],
  bySize: boolean,
): { cells: (string | null)[]; uncertain: boolean } {
  const count = sizes.length
  if (values.length === count) return { cells: values.map((v) => v.text), uncertain: false }
  const spans =
    (bySize && sameSizeSpans(values, sizes)) ||
    mergedSpans(values, count) ||
    evenSpans(values, count)
  const cells = spans.flatMap((span, i) => Array<string | null>(span).fill(values[i]!.text))
  while (cells.length < count) cells.push(null)
  return { cells, uncertain: true }
}

/** Each value alone on its line covers the columns of the size it starts at; null if that doesn't fill the row. */
function sameSizeSpans(values: readonly Value[], sizes: readonly string[]): number[] | null {
  const spans: number[] = []
  let column = 0
  for (const value of values) {
    if (column >= sizes.length) return null
    let span = 1
    if (value.alone) while (sizes[column + span] === sizes[column]) span++
    spans.push(span)
    column += span
  }
  return column === sizes.length ? spans : null
}

/** The columns left over shared among the values alone on their lines; null if there are none, or too few columns. */
function mergedSpans(values: readonly Value[], count: number): number[] | null {
  const merged = values.filter((v) => v.alone).length
  const extra = count - values.length
  if (merged === 0 || extra < 0) return null
  let m = 0
  return values.map((v) => {
    if (!v.alone) return 1
    const share = Math.floor(extra / merged) + (m < extra % merged ? 1 : 0)
    m++
    return 1 + share
  })
}

/** The values spread evenly over the columns in order. */
function evenSpans(values: readonly Value[], count: number): number[] {
  const n = Math.min(values.length, count)
  return values.map((_, i) =>
    i < n ? Math.floor(((i + 1) * count) / n) - Math.floor((i * count) / n) : 0,
  )
}

/** A BB value as a drop (positive down): a "rise" label's value is negated. */
function toDrop(cell: string, label: string): string {
  const value = toNumber(cell)
  if (value === null) return cell
  return String(/rise/i.test(label) ? 0 - value : value)
}

function toNumber(cell: string | null): number | null {
  if (cell === null) return null
  const value = Number.parseFloat(cell.replace('−', '-'))
  return Number.isFinite(value) ? value : null
}

/** A column's name: its size, with its wheel when the size comes with more than one. */
export function columnLabel(table: GeometryTable, column: number): string {
  const { size, wheel } = table.columns[column]!
  const shared = table.columns.filter((c) => c.size === size).length > 1
  if (!shared) return size
  if (wheel) return `${size} · ${wheel}`
  const nth = table.columns.slice(0, column + 1).filter((c) => c.size === size).length
  return `${size} (${nth})`
}

/** Rims from a wheel size cell: one size, or front/rear for mixed wheels. */
export function parseRims(cell: string | null): { front: Rim; rear: Rim } | null {
  if (cell === null) return null
  const rims = [...cell.toLowerCase().matchAll(/650b|700c|29|27\.5|26/g)].map(([m]): Rim =>
    m === '650b' ? '27.5' : m === '700c' ? '29' : (m as Rim),
  )
  const [front, rear = front] = rims
  return front && rear ? { front, rear } : null
}

/** The table with one cell changed, as typed; blank is empty. */
export function editCell(
  table: GeometryTable,
  row: number,
  column: number,
  text: string,
): GeometryTable {
  const cell = text.trim() || null
  return {
    ...table,
    rows: table.rows.map((r, i) =>
      i === row ? { ...r, cells: r.cells.map((c, j) => (j === column ? cell : c)) } : r,
    ),
  }
}

/**
 * The geometry and bike size with the tracing column's values in place of the
 * project's. With a different photo column, also the photographed bike: the
 * traced one with that column's values. Cells that don't read as a sensible
 * number are skipped.
 */
export function applyGeometryTable(
  geometry: Geometry,
  table: GeometryTable,
  column: number,
  photoColumn: number | null = null,
): { geometry: Geometry; size: string; photographed: Photographed | null } {
  const traced = applyColumn(geometry, table, column)
  if (photoColumn === null || photoColumn === column) {
    return { geometry: traced, size: table.columns[column]!.size, photographed: null }
  }
  const { frame, fork, wheels } = applyColumn(traced, table, photoColumn)
  return {
    geometry: traced,
    size: table.columns[column]!.size,
    photographed: { size: table.columns[photoColumn]!.size, frame, fork, wheels },
  }
}

function applyColumn(geometry: Geometry, table: GeometryTable, column: number): Geometry {
  let next: Geometry = geometry
  for (const { field, cells } of table.rows) {
    const cell = cells[column] ?? null
    if (!field || cell === null) continue
    if (field === 'rims') {
      const rims = parseRims(cell)
      if (rims) {
        next = {
          ...next,
          wheels: {
            front: { ...next.wheels.front, rim: rims.front },
            rear: { ...next.wheels.rear, rim: rims.rear },
          },
        }
      }
      continue
    }
    // Travel is "front/rear"; the fork's is the front.
    const value = toNumber(field === 'travel' ? cell.split('/')[0]! : cell)
    if (value === null || (field !== 'bbDrop' && !(value > 0))) continue
    switch (field) {
      case 'axleToCrown':
      case 'travel':
        next = { ...next, fork: { ...next.fork, [field]: value } }
        break
      case 'wheelbase':
      case 'effectiveTopTube':
      case 'frontCentre':
      case 'bbHeight':
        next = { ...next, published: { ...next.published, [field]: value } }
        break
      default:
        next = { ...next, frame: { ...next.frame, [field]: value } }
    }
  }
  return next
}
