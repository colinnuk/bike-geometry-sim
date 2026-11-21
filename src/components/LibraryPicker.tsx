import type { ReactNode } from 'react'
import type { BikeFile } from '../library/bikeSchema'
import type { LibraryIndex } from '../library/buildLibrary'
import { modelLabel, type Selection, type SelectionRequest } from '../library/selection'

interface Props {
  index: LibraryIndex
  selection: Selection
  bike: BikeFile
  configurationId: string
  onSelect: (request: SelectionRequest) => void
  onSelectConfiguration: (id: string) => void
}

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
    <div className="flex items-center justify-between gap-2 text-sm text-slate-700">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-40 rounded border border-slate-300 px-1 py-0.5"
      >
        {children}
      </select>
    </div>
  )
}

/** Brand → model → size → configuration. Each list only offers valid options. */
export default function LibraryPicker({
  index,
  selection,
  bike,
  configurationId,
  onSelect,
  onSelectConfiguration,
}: Props) {
  const brand = index.brands.find((b) => b.name === selection.brand)
  const model = brand?.models.find((m) => m.folder === selection.folder)

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 text-sm font-semibold">Library bike</legend>
      <Picker
        id="library-brand"
        label="Brand"
        value={selection.brand}
        onChange={(name) => onSelect({ brand: name })}
      >
        {index.brands.map((b) => (
          <option key={b.name} value={b.name}>
            {b.name}
          </option>
        ))}
      </Picker>
      <Picker
        id="library-model"
        label="Model"
        value={selection.folder}
        onChange={(folder) => onSelect({ brand: selection.brand, folder })}
      >
        {brand?.models.map((m) => (
          <option key={m.folder} value={m.folder}>
            {modelLabel(m)}
          </option>
        ))}
      </Picker>
      <Picker
        id="library-size"
        label="Size"
        value={selection.size}
        onChange={(size) => onSelect({ brand: selection.brand, folder: selection.folder, size })}
      >
        {model?.sizes.map((s) => (
          <option key={s.size} value={s.size}>
            {s.size}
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
