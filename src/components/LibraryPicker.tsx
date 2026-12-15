import type { ReactNode } from 'react'
import type { BikeFile } from '../library/bikeSchema'
import type { LibraryIndex } from '../library/buildLibrary'
import {
  loadedModelKey,
  modelLabel,
  type LoadedBike,
  type Selection,
  type SelectionRequest,
} from '../library/selection'

interface Props {
  index: LibraryIndex
  selection: Selection
  /** Bikes loaded this session; with none, the picker is the library's alone. */
  loaded: LoadedBike[]
  bike: BikeFile
  configurationId: string
  onSelect: (request: SelectionRequest) => void
  onSelectConfiguration: (id: string) => void
}

/** The Brand value for the loaded bikes: no library brand is empty. */
const LOADED = ''

function Picker({
  id,
  label,
  value,
  onChange,
  children,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm text-slate-700 dark:text-slate-300">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-40 rounded border border-slate-300 px-1 py-0.5 dark:border-slate-600"
      >
        {children}
      </select>
    </div>
  )
}

/**
 * Brand → model → size → configuration. Each list only offers valid options.
 * Loaded bikes sit apart, under a "Loaded bikes" brand.
 */
export default function LibraryPicker({
  index,
  selection,
  loaded,
  bike,
  configurationId,
  onSelect,
  onSelectConfiguration,
}: Props) {
  const selectLoaded = (entry: LoadedBike | undefined) => {
    if (entry) onSelect({ source: 'loaded', key: entry.key })
  }
  const selectBrand = (name: string) =>
    name === LOADED ? selectLoaded(loaded[0]) : onSelect({ brand: name })

  const brandOptions = index.brands.map((b) => (
    <option key={b.name} value={b.name}>
      {b.name}
    </option>
  ))

  let brandValue: string
  let models: { value: string; label: string }[]
  let modelValue: string
  let onModel: (value: string) => void
  let sizes: { value: string; label: string }[]
  let sizeValue: string
  let onSize: (value: string) => void

  if (selection.source === 'loaded') {
    const modelKey = loadedModelKey(bike)
    const byModel = new Map(loaded.map((entry) => [loadedModelKey(entry.bike), entry]))
    brandValue = LOADED
    models = [...byModel].map(([value, { bike: b }]) => ({
      value,
      label: `${b.brand} ${modelLabel({ name: b.model, year: b.year })}`,
    }))
    modelValue = modelKey
    onModel = (value) => selectLoaded(loaded.find((e) => loadedModelKey(e.bike) === value))
    sizes = loaded
      .filter((entry) => loadedModelKey(entry.bike) === modelKey)
      .map((entry) => ({ value: entry.key, label: entry.bike.size }))
    sizeValue = selection.key
    onSize = (key) => onSelect({ source: 'loaded', key })
  } else {
    const brand = index.brands.find((b) => b.name === selection.brand)
    const model = brand?.models.find((m) => m.folder === selection.folder)
    brandValue = selection.brand
    models = (brand?.models ?? []).map((m) => ({ value: m.folder, label: modelLabel(m) }))
    modelValue = selection.folder
    onModel = (folder) => onSelect({ brand: selection.brand, folder })
    sizes = (model?.sizes ?? []).map((s) => ({ value: s.size, label: s.size }))
    sizeValue = selection.size
    onSize = (size) => onSelect({ brand: selection.brand, folder: selection.folder, size })
  }

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-semibold">Library bike</legend>
      <Picker id="library-brand" label="Brand" value={brandValue} onChange={selectBrand}>
        {loaded.length === 0 ? (
          brandOptions
        ) : (
          <>
            <optgroup label="Library">{brandOptions}</optgroup>
            <optgroup label="This session">
              <option value={LOADED}>Loaded bikes</option>
            </optgroup>
          </>
        )}
      </Picker>
      <Picker id="library-model" label="Model" value={modelValue} onChange={onModel}>
        {models.map((m) => (
          <option key={m.value} value={m.value}>
            {m.label}
          </option>
        ))}
      </Picker>
      <Picker id="library-size" label="Size" value={sizeValue} onChange={onSize}>
        {sizes.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </Picker>
      <Picker
        id="library-configuration"
        label="Configuration"
        value={configurationId}
        onChange={onSelectConfiguration}
      >
        {bike.configurations.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </Picker>
    </fieldset>
  )
}
