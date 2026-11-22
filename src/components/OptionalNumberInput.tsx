import { useState, type InputHTMLAttributes } from 'react'

interface Props extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'onChange' | 'onBlur' | 'onKeyDown'
> {
  value: number | null
  onChange: (value: number | null) => void
}

/**
 * A number field that may be left empty. Commits on blur or Enter: an empty
 * entry commits null, a non-numeric one reverts to `value`.
 */
export default function OptionalNumberInput({ value, onChange, ...props }: Props) {
  const [draft, setDraft] = useState<string | null>(null)

  const commit = () => {
    if (draft === null) return
    const parsed = Number(draft)
    if (draft.trim() === '') {
      if (value !== null) onChange(null)
    } else if (Number.isFinite(parsed) && parsed !== value) {
      onChange(parsed)
    }
    setDraft(null)
  }

  return (
    <input
      {...props}
      type="number"
      value={draft ?? value ?? ''}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
      }}
    />
  )
}
