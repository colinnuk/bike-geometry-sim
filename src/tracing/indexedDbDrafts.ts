/**
 * Drafts in the browser's IndexedDB: one database with a store of draft
 * summaries (listed without reading every project), one of projects by draft
 * id, and one of photos by SHA-256.
 */

import { stamp, type DraftStore, type DraftSummary } from './drafts'

const DATABASE = 'bike-tracer-drafts'
const VERSION = 1

/** A photo as stored: bytes rather than a Blob, which every browser can keep. */
interface StoredPhoto {
  type: string
  bytes: ArrayBuffer
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Draft storage was aborted'))
  })
}

function open(factory: IDBFactory | undefined): Promise<IDBDatabase> {
  if (!factory) return Promise.reject(new Error('Draft storage is unavailable in this browser'))
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE, VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      db.createObjectStore('drafts', { keyPath: 'id' })
      db.createObjectStore('projects')
      db.createObjectStore('photos')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Draft storage is unavailable'))
    request.onblocked = () => reject(new Error('Draft storage is blocked by another tab'))
  })
}

/** Deletes `sha`'s photo when no draft in `tx` still uses it. */
async function dropUnused(tx: IDBTransaction, sha: string | null) {
  if (!sha) return
  const drafts = (await done(tx.objectStore('drafts').getAll())) as DraftSummary[]
  if (!drafts.some((d) => d.photoSha === sha)) tx.objectStore('photos').delete(sha)
}

/**
 * Drafts kept in `factory` (normally `indexedDB`). It is opened on first use;
 * if it is missing or won't open, every call rejects.
 */
export function indexedDbDraftStore(factory: IDBFactory | undefined): DraftStore {
  let database: Promise<IDBDatabase> | null = null
  let last = 0
  // A failed open (blocked by another tab, say) is tried again on the next call.
  const db = () =>
    (database ??= open(factory).catch((error: unknown) => {
      database = null
      throw error
    }))

  /** Runs `body` in one transaction over `stores`, resolving once it commits. */
  const transact = async <T>(
    stores: string[],
    mode: IDBTransactionMode,
    body: (tx: IDBTransaction) => Promise<T>,
  ): Promise<T> => {
    const tx = (await db()).transaction(stores, mode)
    const finished = committed(tx)
    try {
      const result = await body(tx)
      await finished
      return result
    } catch (error) {
      finished.catch(() => {})
      // Nothing half-written: what `body` queued before failing is rolled back.
      try {
        tx.abort()
      } catch {
        // Already finished or aborted.
      }
      throw error
    }
  }

  return {
    list: () =>
      transact(['drafts'], 'readonly', async (tx) => {
        const drafts = (await done(tx.objectStore('drafts').getAll())) as DraftSummary[]
        return drafts.sort((a, b) => b.updatedAt - a.updatedAt)
      }),
    load: (id) =>
      transact(['projects'], 'readonly', async (tx) => {
        const project: unknown = await done(tx.objectStore('projects').get(id))
        return project ?? null
      }),
    save: ({ id, name, renamed, project }) =>
      transact(['drafts', 'projects', 'photos'], 'readwrite', async (tx) => {
        const drafts = tx.objectStore('drafts')
        const previous = (await done(drafts.get(id))) as DraftSummary | undefined
        last = stamp(last)
        const photoSha = project.photo?.sha256 ?? null
        drafts.put({ id, name, renamed, updatedAt: last, photoSha } satisfies DraftSummary)
        tx.objectStore('projects').put(project, id)
        if (previous && previous.photoSha !== photoSha) await dropUnused(tx, previous.photoSha)
      }),
    rename: (id, name) =>
      transact(['drafts'], 'readwrite', async (tx) => {
        const drafts = tx.objectStore('drafts')
        const draft = (await done(drafts.get(id))) as DraftSummary | undefined
        if (draft) drafts.put({ ...draft, name, renamed: true })
      }),
    delete: (id) =>
      transact(['drafts', 'projects', 'photos'], 'readwrite', async (tx) => {
        const drafts = tx.objectStore('drafts')
        const draft = (await done(drafts.get(id))) as DraftSummary | undefined
        drafts.delete(id)
        tx.objectStore('projects').delete(id)
        await dropUnused(tx, draft?.photoSha ?? null)
      }),
    putPhoto: async (sha, blob) => {
      const photo: StoredPhoto = { type: blob.type, bytes: await blob.arrayBuffer() }
      await transact(['photos'], 'readwrite', async (tx) => {
        tx.objectStore('photos').put(photo, sha)
      })
    },
    getPhoto: (sha) =>
      transact(['photos'], 'readonly', async (tx) => {
        const photo = (await done(tx.objectStore('photos').get(sha))) as StoredPhoto | undefined
        return photo ? new Blob([photo.bytes], { type: photo.type }) : null
      }),
  }
}

/** The browser's own IndexedDB, or none where reading it throws (some private modes). */
export function browserDraftStore(): DraftStore {
  let factory: IDBFactory | undefined
  try {
    factory = globalThis.indexedDB
  } catch {
    factory = undefined
  }
  return indexedDbDraftStore(factory)
}
