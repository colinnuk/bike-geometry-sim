import { useState, type InputHTMLAttributes } from 'react'
import { FIELD } from './format'

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: string
  /** Called only with text that `valid` accepts. */
  onChange: (value: string) => void
  valid: (text: string) => boolean
  /** Says what's wrong while the text isn't valid. */
  hint: string
}

/**
 * A text field that keeps what's typed but passes on only valid text, so a
 * half-typed URL or a cleared name never reaches the trace (or its draft).
 */
export default function CheckedText({ value, onChange, valid, hint, className, ...rest }: Props) {
  const [text, setText] = useState(value)
  // A change from outside (undo, a table applied) replaces what's typed.
  const [shown, setShown] = useState(value)
  if (value !== shown) {
    setShown(value)
    setText(value)
  }
  const ok = valid(text)
  return (
    <input
      type="text"
      {...rest}
      value={text}
      aria-invalid={!ok || undefined}
      title={ok ? rest.title : hint}
      onChange={(e) => {
        setText(e.target.value)
        if (valid(e.target.value)) onChange(e.target.value)
      }}
      className={`${className ?? FIELD} aria-invalid:border-red-500 aria-invalid:bg-red-50 dark:aria-invalid:bg-red-950`}
    />
  )
}
