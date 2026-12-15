import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { BikeFile } from '../../library/bikeSchema'
import { draftName, type DraftStore, type DraftSummary } from '../../tracing/drafts'
import { seedLinkedPoints } from '../../tracing/linked'
import { parseTraceProject, type TraceProject } from '../../tracing/traceSchema'
import DraftsPanel, { type DraftNotices, type OpenFailure } from './DraftsPanel'
import TraceMode from './TraceMode'

/** How long editing pauses before the draft is saved. */
const AUTOSAVE_MS = 500

interface Props {
  store: DraftStore
  /** A fresh trace of the bike the main view has selected. */
  newTrace: () => TraceProject
  library: { bike: BikeFile; configurationId: string } | null
  active: boolean
  onExit: () => void
  /** Takes the exported trace to the main view as a loaded bike. */
  onSend: (bike: BikeFile) => void
}

/** Which draft the open trace saves to; mutated as it is first saved, renamed, or its photo stored. */
interface Draft {
  /** Null until the first change saves it. */
  id: string | null
  name: string | null
  renamed: boolean
  /** The photo already in the store for this draft. */
  storedSha: string | null
}

interface Opened {
  /** Remounts Trace mode, with a fresh undo history, for each trace opened. */
  key: number
  project: TraceProject
  photo: { blob: Blob; sha256: string } | null
}

const newId = () => crypto.randomUUID()

/**
 * Trace mode saved as drafts: the latest draft reopens on entry, each change
 * is saved shortly after, and the Drafts section switches between them.
 * Storage failing never stops the editing.
 */
export default function DraftedTrace({ store, newTrace, library, active, onExit, onSend }: Props) {
  const [opened, setOpened] = useState<Opened | null>(null)
  /** The open trace's draft id, once it has one. */
  const [currentId, setCurrentId] = useState<string | null>(null)
  /** The draft the open trace saves to. */
  const current = useRef<Draft | null>(null)
  const [drafts, setDrafts] = useState<DraftSummary[]>([])
  const [notices, setNotices] = useState<DraftNotices>({
    unavailable: false,
    photoNotSaved: false,
  })
  /** The last draft that couldn't be opened, and why. */
  const [openFailure, setOpenFailure] = useState<OpenFailure | null>(null)
  const keys = useRef(0)
  /** Photo files loaded this session, until they are stored. */
  const photos = useRef(new Map<string, Blob>())
  /** The change waiting out the autosave delay, and the draft it goes to. */
  const pending = useRef<{ draft: Draft; project: TraceProject } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Writes in order, one at a time. */
  const writes = useRef<Promise<void>>(Promise.resolve())

  const notice = (change: Partial<DraftNotices>) => setNotices((n) => ({ ...n, ...change }))

  const refresh = useCallback(async () => {
    try {
      setDrafts(await store.list())
    } catch {
      notice({ unavailable: true })
    }
  }, [store])

  const write = useCallback(
    async (draft: Draft, project: TraceProject) => {
      if (!draft.id) {
        draft.id = newId()
        if (draft === current.current) setCurrentId(draft.id)
      }
      const sha = project.photo?.sha256 ?? null
      let photoNotSaved = false
      if (sha && sha !== draft.storedSha) {
        const blob = photos.current.get(sha)
        try {
          if (!blob) throw new Error('Photo file not loaded this session')
          await store.putPhoto(sha, blob)
          draft.storedSha = sha
        } catch {
          photoNotSaved = true
        }
      }
      try {
        await store.save({
          id: draft.id,
          name: draft.renamed && draft.name ? draft.name : draftName(project),
          renamed: draft.renamed,
          project,
        })
        // Saving drops the draft's old photo from the store if it uses another now.
        if (draft.storedSha !== sha) draft.storedSha = null
        notice({ unavailable: false, photoNotSaved })
      } catch {
        notice({ unavailable: true })
      }
      await refresh()
    },
    [store, refresh],
  )

  /** Saves the waiting change now; resolves once every write so far is done. */
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    const next = pending.current
    pending.current = null
    if (next) writes.current = writes.current.then(() => write(next.draft, next.project))
    return writes.current
  }, [write])

  const onChange = useCallback(
    (project: TraceProject) => {
      if (!current.current) return
      pending.current = { draft: current.current, project }
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(flush, AUTOSAVE_MS)
    },
    [flush],
  )

  const getPhoto = useCallback((sha: string) => store.getPhoto(sha), [store])

  const onPhotoFile = useCallback((blob: Blob, sha: string) => {
    photos.current.set(sha, blob)
  }, [])

  const show = (draft: Draft, project: TraceProject, photo: Opened['photo'] = null) => {
    keys.current += 1
    current.current = draft
    setCurrentId(draft.id)
    setOpened({ key: keys.current, project, photo })
  }

  const startNew = () => show({ id: null, name: null, renamed: false, storedSha: null }, newTrace())

  /** Opens a stored draft; false if it can't be read, saying why. */
  const load = async (summary: DraftSummary) => {
    try {
      const parsed = parseTraceProject(await store.load(summary.id))
      if (!parsed.ok) {
        setOpenFailure({ name: summary.name, errors: parsed.errors })
        return false
      }
      setOpenFailure(null)
      const sha = parsed.project.photo?.sha256
      const blob = sha ? await store.getPhoto(sha).catch(() => null) : null
      // Kept so it can be stored again if undo brings it back after another photo replaced it.
      if (blob && sha) photos.current.set(sha, blob)
      show(
        {
          id: summary.id,
          name: summary.name,
          renamed: summary.renamed,
          storedSha: blob ? sha! : null,
        },
        // A draft saved before landmarks were shared gets their points from them.
        seedLinkedPoints(parsed.project),
        blob && sha ? { blob, sha256: sha } : null,
      )
      return true
    } catch (error) {
      setOpenFailure({ name: summary.name, errors: [(error as Error).message] })
      return false
    }
  }

  /** Opens the latest of `list`, or a new trace with none (or none listed: `null`). */
  const enter = useEffectEvent(async (list: DraftSummary[] | null) => {
    if (!list) notice({ unavailable: true })
    setDrafts(list ?? [])
    const latest = list?.[0]
    if (!latest || !(await load(latest))) startNew()
  })

  useEffect(() => {
    let cancelled = false
    store.list().then(
      (list) => !cancelled && void enter(list),
      () => !cancelled && void enter(null),
    )
    return () => {
      cancelled = true
    }
  }, [store])

  // Leaving the page saves what's waiting, as far as the browser lets it.
  useEffect(() => {
    const save = () => void flush()
    window.addEventListener('pagehide', save)
    return () => {
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [flush])

  const open = async (id: string) => {
    await flush()
    const summary = drafts.find((d) => d.id === id)
    if (summary && !(await load(summary))) await refresh()
  }

  const remove = async (id: string) => {
    await flush()
    try {
      await store.delete(id)
    } catch {
      notice({ unavailable: true })
      return
    }
    const list = await store.list().catch(() => [])
    setDrafts(list)
    if (current.current?.id !== id) return
    const latest = list[0]
    if (!latest || !(await load(latest))) startNew()
  }

  const rename = async (id: string, name: string) => {
    const draft = current.current
    if (draft?.id === id) {
      draft.name = name
      draft.renamed = true
    }
    await flush()
    try {
      await store.rename(id, name)
    } catch {
      notice({ unavailable: true })
    }
    await refresh()
  }

  if (!opened) {
    return (
      <p className="p-4 text-sm text-slate-500 dark:text-slate-400" hidden={!active}>
        Opening your latest draft…
      </p>
    )
  }

  return (
    <TraceMode
      key={opened.key}
      initial={opened.project}
      storedPhoto={opened.photo}
      library={library}
      active={active}
      onChange={onChange}
      onPhotoFile={onPhotoFile}
      onExit={onExit}
      onSend={onSend}
      drafts={
        <DraftsPanel
          drafts={drafts}
          currentId={currentId}
          notices={notices}
          openFailure={openFailure}
          getPhoto={getPhoto}
          onOpen={(id) => void open(id)}
          onRename={(id, name) => void rename(id, name)}
          onDelete={(id) => void remove(id)}
          onNew={() => {
            void flush().then(startNew)
          }}
        />
      }
    />
  )
}
