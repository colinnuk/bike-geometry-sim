// @vitest-environment node
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import type { BikeFile } from '../library/bikeSchema'
import { GENERIC_TRAIL } from '../test/genericTrail'
import { draftName, memoryDraftStore, type DraftStore } from './drafts'
import { indexedDbDraftStore } from './indexedDbDrafts'
import { newProject } from './session'
import type { TraceProject } from './traceSchema'

const BIKE = {
  brand: 'Rocky Mountain',
  model: 'Altitude',
  year: 2021,
  size: 'L',
  category: 'enduro',
  source: { url: null, notes: null },
  configurations: [{ id: 'neutral', label: 'Neutral' }],
} as unknown as BikeFile

function project(overrides: Partial<TraceProject['bike']> = {}): TraceProject {
  const fresh = newProject(BIKE, 'neutral', GENERIC_TRAIL)
  return { ...fresh, bike: { ...fresh.bike, ...overrides } }
}

function withRims(p: TraceProject, front: '29' | '27.5', rear: '29' | '27.5'): TraceProject {
  const { wheels } = p.geometry
  return {
    ...p,
    geometry: {
      ...p.geometry,
      wheels: { front: { ...wheels.front, rim: front }, rear: { ...wheels.rear, rim: rear } },
    },
  }
}

function withPhoto(p: TraceProject, sha256: string): TraceProject {
  return { ...p, photo: { url: null, filename: 'bike.jpg', width: 100, height: 50, sha256 } }
}

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)
const photo = (text: string) => new Blob([text], { type: 'image/jpeg' })

describe('draftName', () => {
  it('names a draft after the bike, its size and its rims', () => {
    expect(draftName(project())).toBe('Rocky Mountain Altitude 2021 · L · 29"')
    expect(draftName(withRims(project(), '27.5', '27.5'))).toBe(
      'Rocky Mountain Altitude 2021 · L · 27.5"',
    )
  })

  it('gives both rims of a bike with mixed wheels, front first', () => {
    expect(draftName(withRims(project(), '29', '27.5'))).toBe(
      'Rocky Mountain Altitude 2021 · L · 29"/27.5"',
    )
  })

  it('leaves out an unknown year', () => {
    expect(draftName(project({ year: null }))).toBe('Rocky Mountain Altitude · L · 29"')
  })
})

describe.each<[string, () => DraftStore]>([
  ['in memory', () => memoryDraftStore()],
  ['IndexedDB', () => indexedDbDraftStore(new IDBFactory())],
])('DraftStore (%s)', (_, makeStore) => {
  it('saves, lists newest first, and loads drafts', async () => {
    const store = makeStore()
    expect(await store.list()).toEqual([])

    await store.save({ id: 'one', name: 'First', renamed: false, project: project() })
    await new Promise((resolve) => setTimeout(resolve, 5))
    await store.save({
      id: 'two',
      name: 'Second',
      renamed: false,
      project: withPhoto(project(), SHA_A),
    })

    const drafts = await store.list()
    expect(drafts.map((d) => [d.id, d.name, d.photoSha])).toEqual([
      ['two', 'Second', SHA_A],
      ['one', 'First', null],
    ])
    expect(drafts[0]!.updatedAt).toBeGreaterThan(drafts[1]!.updatedAt)
    expect(await store.load('one')).toEqual(project())
    expect(await store.load('missing')).toBeNull()
  })

  it('renames a draft, keeping its renamed flag through saves that pass it on', async () => {
    const store = makeStore()
    await store.save({ id: 'one', name: 'Auto', renamed: false, project: project() })
    await store.rename('one', 'My bike')
    expect(await store.list()).toMatchObject([{ id: 'one', name: 'My bike', renamed: true }])
  })

  it('stores a photo once and deletes it only with the last draft using it', async () => {
    const store = makeStore()
    await store.putPhoto(SHA_A, photo('pixels'))
    await store.save({
      id: 'one',
      name: 'One',
      renamed: false,
      project: withPhoto(project(), SHA_A),
    })
    await store.save({
      id: 'two',
      name: 'Two',
      renamed: false,
      project: withPhoto(project(), SHA_A),
    })

    const blob = await store.getPhoto(SHA_A)
    expect(await blob?.text()).toBe('pixels')
    expect(blob?.type).toBe('image/jpeg')

    await store.delete('one')
    expect((await store.list()).map((d) => d.id)).toEqual(['two'])
    expect(await store.getPhoto(SHA_A)).not.toBeNull()

    await store.delete('two')
    expect(await store.list()).toEqual([])
    expect(await store.getPhoto(SHA_A)).toBeNull()
  })

  it('deletes a photo a draft no longer uses once it is saved with another', async () => {
    const store = makeStore()
    await store.putPhoto(SHA_A, photo('old'))
    await store.save({
      id: 'one',
      name: 'One',
      renamed: false,
      project: withPhoto(project(), SHA_A),
    })
    await store.putPhoto(SHA_B, photo('new'))
    await store.save({
      id: 'one',
      name: 'One',
      renamed: false,
      project: withPhoto(project(), SHA_B),
    })

    expect(await store.getPhoto(SHA_A)).toBeNull()
    expect(await (await store.getPhoto(SHA_B))?.text()).toBe('new')
  })
})

it('rejects every call when IndexedDB cannot be opened', async () => {
  const store = indexedDbDraftStore(undefined)
  await expect(store.list()).rejects.toThrow(/unavailable/i)
  await expect(
    store.save({ id: 'one', name: 'One', renamed: false, project: project() }),
  ).rejects.toThrow()
})
