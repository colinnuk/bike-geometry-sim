import { useEffect, useId, useRef } from 'react'
import { BUTTON } from './format'

interface Props {
  title: string
  message: string
  confirmLabel: string
  onConfirm: () => void
  onCancel: () => void
}

/** A modal question over the page; Escape or Cancel declines. */
export default function ConfirmDialog({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
}: Props) {
  const titleId = useId()
  const messageId = useId()
  const cancelRef = useRef<HTMLButtonElement>(null)

  // The safe choice has focus, so a stray Enter doesn't replace anything.
  useEffect(() => cancelRef.current?.focus(), [])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel()
        }}
        className="flex max-w-sm flex-col gap-3 rounded bg-white p-4 shadow-lg dark:bg-slate-900"
      >
        <h2 id={titleId} className="font-semibold">
          {title}
        </h2>
        <p id={messageId} className="text-sm">
          {message}
        </p>
        <div className="flex justify-end gap-2">
          <button ref={cancelRef} type="button" onClick={onCancel} className={BUTTON}>
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded border border-red-700 bg-red-700 px-2 py-0.5 text-sm text-white hover:bg-red-800 dark:border-red-600 dark:bg-red-600 dark:hover:bg-red-700"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
