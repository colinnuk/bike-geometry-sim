import { useState, type InputHTMLAttributes } from 'react'

interface Props extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'onChange' | 'onBlur' | 'onKeyDown'
> {
  value: number
  onChange: (value: number) => void
}

/**
 * A number field that commits on blur or Enter. An empty or non-numeric entry
 * reverts to `value`.
 */
export default function NumberInput({ value, onChange, ...props }: Props) {
  // While the rider is typing, the field shows their draft instead of `value`.
  const [draft, setDraft] = useState<string | null>(null)

  const commit = () => {
    if (draft === null) return
    const parsed = Number(draft)
    if (draft.trim() !== '' && Number.isFinite(parsed)) onChange(parsed)
    setDraft(null)
  }

  return (
    <input
      {...props}
      type="number"
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
      }}
    />
  )
}
