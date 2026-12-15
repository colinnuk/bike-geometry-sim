import { useState } from 'react'
import { FIELDS, getField, setField, type NumericField } from '../../editing/fields'
import { categorySchema, rimSchema } from '../../library/bikeSchema'
import type { TraceProject } from '../../tracing/traceSchema'
import NumberInput from '../NumberInput'
import OptionalNumberInput from '../OptionalNumberInput'
import CheckedText from './CheckedText'
import { BUTTON, FIELD, notEmpty, urlOrEmpty } from './format'
import PasteTable from './PasteTable'

type Geometry = TraceProject['geometry']
type Published = NonNullable<Geometry['published']>
type Photographed = NonNullable<TraceProject['calibration']['geometry']>

const FRAME_FIELDS: NumericField[] = [
  'stack',
  'reach',
  'headAngle',
  'seatAngle',
  'headTubeLength',
  'seatTubeLength',
  'chainstayLength',
  'bbDrop',
]
const FORK_FIELDS: NumericField[] = ['axleToCrown', 'offset', 'lowerHeadsetStack']
const TYRE_FIELDS: NumericField[] = ['frontTyreWidth', 'rearTyreWidth']
/** Fields that may be zero or negative. */
const SIGNED = new Set<NumericField>(['bbDrop', 'lowerHeadsetStack'])

const PUBLISHED: { key: keyof Published; label: string }[] = [
  { key: 'wheelbase', label: 'Published wheelbase' },
  { key: 'trail', label: 'Published trail' },
  { key: 'bbHeight', label: 'Published BB height' },
  { key: 'effectiveTopTube', label: 'Published effective top tube' },
  { key: 'frontCentre', label: 'Published front centre' },
]

interface Props {
  bike: TraceProject['bike']
  configuration: TraceProject['configuration']
  geometry: Geometry
  onBike: (bike: TraceProject['bike']) => void
  onConfiguration: (configuration: TraceProject['configuration']) => void
  onGeometry: (geometry: Geometry) => void
  /** The bike in the photo when it isn't the one traced. */
  photographed: Photographed | null
  /** A pasted table's columns, applied as one change. */
  onApplyTable: (geometry: Geometry, size: string, photographed: Photographed | null) => void
  onClearPhotographed: () => void
}

/** The published numbers and bike details the exported file carries. */
export default function GeometryPanel({
  bike,
  configuration,
  geometry,
  onBike,
  onConfiguration,
  onGeometry,
  photographed,
  onApplyTable,
  onClearPhotographed,
}: Props) {
  const text = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    check?: { valid: (text: string) => boolean; hint: string },
  ) => (
    <label className="contents">
      <span>{label}</span>
      {check ? (
        <CheckedText value={value} onChange={onChange} {...check} />
      ) : (
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={FIELD}
        />
      )}
    </label>
  )
  const required = { valid: notEmpty, hint: 'Required' }
  const number = (field: NumericField) => (
    <label key={field} className="contents">
      <span>
        {FIELDS[field].label} ({FIELDS[field].unit})
      </span>
      <NumberInput
        aria-label={FIELDS[field].label}
        value={getField(geometry, field)}
        step={FIELDS[field].step}
        onChange={(value) =>
          (SIGNED.has(field) || value > 0) &&
          onGeometry({ ...geometry, ...setField(geometry, field, value) })
        }
        className={FIELD}
      />
    </label>
  )
  const rim = (end: 'front' | 'rear') => (
    <label className="contents">
      <span>{end === 'front' ? 'Front rim' : 'Rear rim'}</span>
      <select
        aria-label={end === 'front' ? 'Front rim' : 'Rear rim'}
        value={geometry.wheels[end].rim}
        onChange={(e) =>
          onGeometry({
            ...geometry,
            wheels: {
              ...geometry.wheels,
              [end]: { ...geometry.wheels[end], rim: rimSchema.parse(e.target.value) },
            },
          })
        }
        className={FIELD}
      >
        {rimSchema.options.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <section aria-labelledby="trace-geometry" className="flex flex-col gap-2">
      <h3 id="trace-geometry" className="font-medium">
        Geometry
      </h3>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        The published numbers for the bike being traced. Calibration targets come from them too.
      </p>
      <PasteTable geometry={geometry} size={bike.size} onApply={onApplyTable} />
      {photographed && (
        <div
          role="note"
          aria-label="Photographed bike"
          className="flex items-center gap-2 rounded bg-amber-50 p-1 text-xs dark:bg-amber-950"
        >
          <span className="flex-1">
            Photo shows {photographedLabel(photographed)}: calibration places its landmarks from
            that bike, not the one traced.
          </span>
          <button type="button" className={BUTTON} onClick={onClearPhotographed}>
            Clear photographed bike
          </button>
        </div>
      )}
      <div className="grid grid-cols-[auto_1fr] items-center gap-1 text-sm">
        {text('Brand', bike.brand, (brand) => onBike({ ...bike, brand }), required)}
        {text('Model', bike.model, (model) => onBike({ ...bike, model }), required)}
        <label className="contents">
          <span>Year</span>
          <OptionalNumberInput
            aria-label="Year"
            value={bike.year}
            step={1}
            onChange={(year) =>
              (year === null || Number.isInteger(year)) && onBike({ ...bike, year })
            }
            className={FIELD}
          />
        </label>
        {text('Size', bike.size, (size) => onBike({ ...bike, size }), required)}
        <label className="contents">
          <span>Category</span>
          <select
            aria-label="Category"
            value={bike.category}
            onChange={(e) => onBike({ ...bike, category: categorySchema.parse(e.target.value) })}
            className={FIELD}
          >
            {categorySchema.options.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
        {text(
          'Geometry source URL',
          bike.source.url ?? '',
          (url) => onBike({ ...bike, source: { ...bike.source, url: url.trim() || null } }),
          { valid: urlOrEmpty, hint: 'A full URL, starting https://' },
        )}
        {text('Notes', bike.source.notes ?? '', (notes) =>
          onBike({ ...bike, source: { ...bike.source, notes: notes || null } }),
        )}
        {text(
          'Configuration id',
          configuration.id,
          (id) => onConfiguration({ ...configuration, id }),
          required,
        )}
        {text(
          'Configuration label',
          configuration.label,
          (label) => onConfiguration({ ...configuration, label }),
          required,
        )}

        {FRAME_FIELDS.map(number)}
        {FORK_FIELDS.map(number)}
        <label className="contents">
          <span>Fork travel (mm)</span>
          <OptionalNumberInput
            aria-label="Fork travel"
            value={geometry.fork.travel ?? null}
            onChange={(travel) => {
              if (travel !== null && !(travel > 0)) return
              // A fork spring needs travel, so it goes with it.
              const fork = without(without(geometry.fork, 'travel'), 'spring')
              onGeometry({
                ...geometry,
                fork: travel === null ? fork : { ...geometry.fork, travel },
              })
            }}
            className={FIELD}
          />
        </label>
        {rim('front')}
        {rim('rear')}
        {TYRE_FIELDS.map(number)}

        {PUBLISHED.map(({ key, label }) => (
          <label key={key} className="contents">
            <span>{label} (mm)</span>
            <OptionalNumberInput
              aria-label={label}
              value={geometry.published?.[key] ?? null}
              onChange={(value) => {
                const published: Published = { ...geometry.published }
                if (value === null) delete published[key]
                else if (key === 'trail' || value > 0) published[key] = value
                else return
                onGeometry(
                  Object.keys(published).length > 0
                    ? { ...geometry, published }
                    : without(geometry, 'published'),
                )
              }}
              className={FIELD}
            />
          </label>
        ))}

        <label className="contents">
          <span>Chainring (T)</span>
          <NumberInput
            aria-label="Chainring"
            value={geometry.drivetrain.chainring}
            step={1}
            onChange={(chainring) =>
              Number.isInteger(chainring) &&
              chainring > 0 &&
              onGeometry({ ...geometry, drivetrain: { ...geometry.drivetrain, chainring } })
            }
            className={FIELD}
          />
        </label>
        <label className="contents">
          <span>Cogs (T)</span>
          <CogsInput
            cogs={geometry.drivetrain.cogs}
            onChange={(cogs) =>
              onGeometry({ ...geometry, drivetrain: { ...geometry.drivetrain, cogs } })
            }
          />
        </label>
      </div>
    </section>
  )
}

/** Cog teeth as a comma-separated list, committed (sorted) on blur or Enter; a bad entry reverts. */
function CogsInput({
  cogs,
  onChange,
}: {
  cogs: readonly number[]
  onChange: (cogs: number[]) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft === null) return
    const parsed = draft
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number)
    if (parsed.length > 0 && parsed.every((t) => Number.isInteger(t) && t > 0)) {
      onChange([...new Set(parsed)].sort((a, b) => a - b))
    }
    setDraft(null)
  }
  return (
    <input
      type="text"
      aria-label="Cogs"
      value={draft ?? cogs.join(', ')}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
      }}
      className={FIELD}
    />
  )
}

/** e.g. `L · 29"`, or `L · 29"/27.5"` for mixed wheels; "another bike" without a size. */
function photographedLabel({ size, wheels }: Photographed): string {
  const { front, rear } = wheels
  const rims = front.rim === rear.rim ? `${front.rim}"` : `${front.rim}"/${rear.rim}"`
  return `${size ?? 'another bike'} · ${rims}`
}

function without<T extends object>(record: T, key: keyof T): T {
  const copy = { ...record }
  delete copy[key]
  return copy
}
