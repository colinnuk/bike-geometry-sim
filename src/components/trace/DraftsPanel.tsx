import { useEffect, useState } from 'react'
import type { DraftSummary } from '../../tracing/drafts'
import ConfirmDialog from './ConfirmDialog'
import { BUTTON, FIELD } from './format'

export interface DraftNotices {
  /** Drafts can't be stored at all in this browser. */
  unavailable: boolean
  /** The open trace is saved, but its photo couldn't be. */
  photoNotSaved: boolean
}

/** A draft that couldn't be opened, and why. */
export interface OpenFailure {
  name: string
  errors: string[]
}

interface Props {
  drafts: readonly DraftSummary[]
  /** The open trace's draft; null until its first change saves it. */
  currentId: string | null
  notices: DraftNotices
  openFailure: OpenFailure | null
  getPhoto: (sha: string) => Promise<Blob | null>
  onOpen: (id: string) => void
  onRename: (id: string, name: string) => void
  onDelete: (id: string) => void
  onNew: () => void
}

const EDITED = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** The traces saved in this browser, to switch between, rename or delete. */
export default function DraftsPanel({
  drafts,
  currentId,
  notices,
  openFailure,
  getPhoto,
  onOpen,
  onRename,
  onDelete,
  onNew,
}: Props) {
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const [deleting, setDeleting] = useState<DraftSummary | null>(null)

  return (
    <section aria-labelledby="trace-drafts" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="trace-drafts" className="font-medium">
          Drafts
        </h3>
        <button type="button" onClick={onNew} className={BUTTON}>
          New trace
        </button>
      </div>
      {notices.unavailable && (
        <p
          role="status"
          className="rounded border border-amber-300 bg-amber-50 p-2 text-sm dark:border-amber-700 dark:bg-amber-950"
        >
          Drafts aren’t being saved: this browser won’t store them (private browsing?). Export the
          tracing project to keep your work.
        </p>
      )}
      {notices.photoNotSaved && (
        <p
          role="status"
          className="rounded border border-amber-300 bg-amber-50 p-2 text-sm dark:border-amber-700 dark:bg-amber-950"
        >
          Photo not saved; reload it from file when you come back. The trace itself is saved. To
          make room, delete old drafts below.
        </p>
      )}
      {openFailure && (
        <div
          role="alert"
          className="rounded border border-red-300 bg-red-50 p-2 text-sm dark:border-red-800 dark:bg-red-950 dark:text-red-300"
        >
          <p>Couldn’t open “{openFailure.name}”:</p>
          <ul className="list-disc pl-5 text-xs break-words">
            {openFailure.errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      )}
      {currentId === null && !notices.unavailable && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          This trace is saved as a draft in this browser once you change something.
        </p>
      )}
      {drafts.length > 0 && (
        <ul className="flex flex-col gap-1">
          {drafts.map((draft) => {
            const open = draft.id === currentId
            return (
              <li
                key={draft.id}
                aria-label={draft.name}
                aria-current={open || undefined}
                className={`flex gap-2 rounded border p-1 text-sm ${open ? 'border-blue-400 bg-blue-50 dark:border-blue-500 dark:bg-blue-950' : 'border-slate-200 dark:border-slate-700'}`}
              >
                <Thumbnail sha={draft.photoSha} getPhoto={getPhoto} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  {renaming?.id === draft.id ? (
                    <form
                      className="flex gap-1"
                      onSubmit={(e) => {
                        e.preventDefault()
                        const name = renaming.name.trim()
                        if (name) onRename(draft.id, name)
                        setRenaming(null)
                      }}
                    >
                      <input
                        aria-label="Draft name"
                        value={renaming.name}
                        autoFocus
                        onChange={(e) => setRenaming({ id: draft.id, name: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setRenaming(null)
                        }}
                        className={FIELD}
                      />
                      <button type="submit" className={BUTTON}>
                        Save
                      </button>
                    </form>
                  ) : (
                    <span className="font-medium break-words">
                      {draft.name}
                      {open && (
                        <span className="font-normal text-slate-500 dark:text-slate-400">
                          {' '}
                          (open)
                        </span>
                      )}
                    </span>
                  )}
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    Edited {EDITED.format(draft.updatedAt)}
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      disabled={open}
                      onClick={() => onOpen(draft.id)}
                      className={BUTTON}
                    >
                      Open
                    </button>
                    <button
                      type="button"
                      onClick={() => setRenaming({ id: draft.id, name: draft.name })}
                      className={BUTTON}
                    >
                      Rename
                    </button>
                    <button type="button" onClick={() => setDeleting(draft)} className={BUTTON}>
                      Delete
                    </button>
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete the draft?"
          message={`“${deleting.name}” is deleted from this browser, with its photo unless another draft uses it. This can’t be undone.`}
          confirmLabel="Delete"
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setDeleting(null)
            onDelete(deleting.id)
          }}
        />
      )}
    </section>
  )
}

/** A draft's photo, small; nothing while it loads or when there is none. */
function Thumbnail({
  sha,
  getPhoto,
}: {
  sha: string | null
  getPhoto: (sha: string) => Promise<Blob | null>
}) {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    // Object URLs need a real browser; the page works without the thumbnail.
    if (!sha || typeof URL.createObjectURL !== 'function') return
    let cancelled = false
    let created: string | null = null
    getPhoto(sha).then(
      (blob) => {
        if (cancelled || !blob) return
        created = URL.createObjectURL(blob)
        setUrl(created)
      },
      () => {},
    )
    return () => {
      cancelled = true
      if (created) URL.revokeObjectURL(created)
      setUrl(null)
    }
  }, [sha, getPhoto])

  return (
    <div className="h-12 w-16 shrink-0 overflow-hidden rounded bg-slate-100 dark:bg-slate-800">
      {url && <img src={url} alt="" className="h-full w-full object-cover" />}
    </div>
  )
}
