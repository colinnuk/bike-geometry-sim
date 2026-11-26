/**
 * Undo and redo around any reducer. Each action done is one step, except that
 * the actions between `beginGroup` and `endGroup` (a whole drag, say) are one
 * step together. Steps that leave the state as it was aren't kept. Pure.
 */

export interface History<S> {
  /** Oldest first. */
  past: readonly S[]
  present: S
  /** Next to redo first. */
  future: readonly S[]
  /** The state when the open group began; null with no group open. */
  groupStart: S | null
}

export type HistoryAction<A> =
  | { type: 'do'; action: A }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'beginGroup' }
  | { type: 'endGroup' }

export function startHistory<S>(present: S): History<S> {
  return { past: [], present, future: [], groupStart: null }
}

export const canUndo = (history: History<unknown>) =>
  history.past.length > 0 || (history.groupStart !== null && history.groupStart !== history.present)
export const canRedo = (history: History<unknown>) => history.future.length > 0

export function withHistory<S, A>(
  reducer: (state: S, action: A) => S,
): (history: History<S>, action: HistoryAction<A>) => History<S> {
  return (history, action) => {
    switch (action.type) {
      case 'do': {
        const next = reducer(history.present, action.action)
        if (next === history.present || sameValue(next, history.present)) return history
        if (history.groupStart !== null) return { ...history, present: next }
        return {
          past: [...history.past, history.present],
          present: next,
          future: [],
          groupStart: null,
        }
      }
      case 'beginGroup':
        return { ...endGroup(history), groupStart: history.present }
      case 'endGroup':
        return endGroup(history)
      case 'undo': {
        const closed = endGroup(history)
        const previous = closed.past.at(-1)
        if (previous === undefined) return history
        return {
          past: closed.past.slice(0, -1),
          present: previous,
          future: [closed.present, ...closed.future],
          groupStart: null,
        }
      }
      case 'redo': {
        const closed = endGroup(history)
        const [next, ...future] = closed.future
        if (next === undefined) return history
        return { past: [...closed.past, closed.present], present: next, future, groupStart: null }
      }
    }
  }
}

/** Closes the open group as one step, or as none if it changed nothing. */
function endGroup<S>(history: History<S>): History<S> {
  const start = history.groupStart
  if (start === null) return history
  if (start === history.present || sameValue(start, history.present)) {
    return { ...history, present: start, groupStart: null }
  }
  return { ...history, past: [...history.past, start], future: [], groupStart: null }
}

/** Deep equality of plain data: objects, arrays and primitives. */
function sameValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keysA = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined)
  const keysB = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined)
  if (keysA.length !== keysB.length) return false
  return keysA.every((k) =>
    sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
  )
}
