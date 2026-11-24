/**
 * Drafts: traces saved in the browser as they are edited, so nothing is lost
 * to a reload or a stray click. A draft's project is stored as JSON-ready
 * data; its photo is stored once per SHA-256, however many drafts use it.
 */

import type { TraceProject } from './traceSchema'

export interface DraftSummary {
  id: string
  name: string
  /** Named by the user, so saves keep the name rather than the bike's. */
  renamed: boolean
  /** Milliseconds since the epoch. */
  updatedAt: number
  photoSha: string | null
}

export interface DraftToSave {
  id: string
  name: string
  renamed: boolean
  project: TraceProject
}

/**
 * Where drafts live. Every call may reject (storage full or unavailable), and
 * callers carry on without it.
 */
export interface DraftStore {
  /** Most recently edited first. */
  list(): Promise<DraftSummary[]>
  /** The project as stored, for `parseTraceProject` to check and upgrade; null if there's none. */
  load(id: string): Promise<unknown>
  /** Creates or replaces a draft, stamping it now; drops a photo it no longer uses that no other draft does. */
  save(draft: DraftToSave): Promise<void>
  rename(id: string, name: string): Promise<void>
  /** Deletes a draft, and its photo when no other draft uses it. */
  delete(id: string): Promise<void>
  putPhoto(sha: string, blob: Blob): Promise<void>
  /** Null when the photo isn't stored. */
  getPhoto(sha: string): Promise<Blob | null>
}

/** `<brand> <model> <year> · <size> · <rims>`, the year left out when unknown. */
export function draftName(project: TraceProject): string {
  const { brand, model, year, size } = project.bike
  const { front, rear } = project.geometry.wheels
  const rims = front.rim === rear.rim ? `${front.rim}"` : `${front.rim}"/${rear.rim}"`
  return `${[brand, model, year].filter((part) => part !== null).join(' ')} · ${size} · ${rims}`
}

/** Increasing stamps, so two saves in the same millisecond still list in order. */
export function stamp(previous: number): number {
  return Math.max(Date.now(), previous + 1)
}

/** Drafts held in memory: for tests, and gone on reload. */
export function memoryDraftStore(): DraftStore {
  const drafts = new Map<string, { summary: DraftSummary; project: TraceProject }>()
  const photos = new Map<string, Blob>()
  let last = 0
  const dropUnused = (sha: string | null) => {
    if (sha && ![...drafts.values()].some((d) => d.summary.photoSha === sha)) photos.delete(sha)
  }

  return {
    async list() {
      return [...drafts.values()]
        .map((d) => ({ ...d.summary }))
        .sort((a, b) => b.updatedAt - a.updatedAt)
    },
    async load(id) {
      return structuredClone(drafts.get(id)?.project ?? null)
    },
    async save({ id, name, renamed, project }) {
      const previous = drafts.get(id)?.summary.photoSha ?? null
      last = stamp(last)
      const photoSha = project.photo?.sha256 ?? null
      drafts.set(id, {
        summary: { id, name, renamed, updatedAt: last, photoSha },
        project: structuredClone(project),
      })
      if (previous !== photoSha) dropUnused(previous)
    },
    async rename(id, name) {
      const draft = drafts.get(id)
      if (draft) draft.summary = { ...draft.summary, name, renamed: true }
    },
    async delete(id) {
      const draft = drafts.get(id)
      drafts.delete(id)
      dropUnused(draft?.summary.photoSha ?? null)
    },
    async putPhoto(sha, blob) {
      photos.set(sha, blob)
    },
    async getPhoto(sha) {
      return photos.get(sha) ?? null
    },
  }
}
