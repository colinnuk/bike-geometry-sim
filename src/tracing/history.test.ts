// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { canRedo, canUndo, startHistory, withHistory } from './history'

interface Counter {
  value: number
}
type CounterAction = { type: 'add'; by: number } | { type: 'set'; to: number }

const step = withHistory((state: Counter, action: CounterAction): Counter => {
  switch (action.type) {
    case 'add':
      return { value: state.value + action.by }
    case 'set':
      return { value: action.to }
  }
})

const add = (by: number) => ({ type: 'do', action: { type: 'add', by } }) as const

describe('history', () => {
  it('undoes and redoes single actions', () => {
    let h = startHistory<Counter>({ value: 0 })
    expect(canUndo(h)).toBe(false)
    h = step(h, add(1))
    h = step(h, add(2))
    expect(h.present).toEqual({ value: 3 })

    h = step(h, { type: 'undo' })
    expect(h.present).toEqual({ value: 1 })
    expect(canRedo(h)).toBe(true)
    h = step(h, { type: 'undo' })
    expect(h.present).toEqual({ value: 0 })
    expect(canUndo(h)).toBe(false)

    h = step(h, { type: 'redo' })
    h = step(h, { type: 'redo' })
    expect(h.present).toEqual({ value: 3 })
    expect(canRedo(h)).toBe(false)
  })

  it('ignores undo and redo with nothing to undo or redo', () => {
    const h = startHistory<Counter>({ value: 0 })
    expect(step(h, { type: 'undo' })).toBe(h)
    expect(step(h, { type: 'redo' })).toBe(h)
  })

  it('clears redo when a new action is done', () => {
    let h = startHistory<Counter>({ value: 0 })
    h = step(h, add(1))
    h = step(h, { type: 'undo' })
    h = step(h, add(5))
    expect(canRedo(h)).toBe(false)
    expect(h.present).toEqual({ value: 5 })
    h = step(h, { type: 'undo' })
    expect(h.present).toEqual({ value: 0 })
  })

  it('undoes the actions between beginGroup and endGroup as one step', () => {
    let h = startHistory<Counter>({ value: 0 })
    h = step(h, add(1))
    h = step(h, { type: 'beginGroup' })
    for (const by of [1, 1, 1]) h = step(h, add(by))
    h = step(h, { type: 'endGroup' })
    expect(h.present).toEqual({ value: 4 })

    h = step(h, { type: 'undo' })
    expect(h.present).toEqual({ value: 1 })
    h = step(h, { type: 'redo' })
    expect(h.present).toEqual({ value: 4 })
  })

  it('adds no step for an action or group that leaves the state unchanged', () => {
    let h = startHistory<Counter>({ value: 2 })
    const unchanged = step(h, { type: 'do', action: { type: 'set', to: 2 } })
    expect(unchanged).toBe(h)
    expect(canUndo(unchanged)).toBe(false)

    h = step(h, { type: 'beginGroup' })
    h = step(h, add(1))
    h = step(h, add(-1))
    h = step(h, { type: 'endGroup' })
    expect(canUndo(h)).toBe(false)
  })

  it('closes an open group before undoing', () => {
    let h = startHistory<Counter>({ value: 0 })
    h = step(h, { type: 'beginGroup' })
    h = step(h, add(1))
    h = step(h, add(1))
    h = step(h, { type: 'undo' })
    expect(h.present).toEqual({ value: 0 })
    h = step(h, add(7))
    h = step(h, { type: 'undo' })
    expect(h.present).toEqual({ value: 0 })
  })
})
