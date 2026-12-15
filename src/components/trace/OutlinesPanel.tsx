import { useState } from 'react'
import { MIN_RING } from '../../tracing/session'
import type { TraceProject } from '../../tracing/traceSchema'
import { BUTTON, FIELD } from './format'

/** A ring being clicked out: a new outline's path on `body`, or a hole in outline `outline`. */
export interface OutlineDraft {
  body: string
  outline: number | null
  vertices: number
}

interface Props {
  /** The topology's bodies; null until one is picked. */
  bodies: readonly string[] | null
  outlines: TraceProject['outlines']
  draft: OutlineDraft | null
  /** The outline whose vertices are shown for editing. */
  editing: number | null
  /** A vertex is selected and its ring can spare it. */
  canDeleteVertex: boolean
  /** Null when Guess outlines can fill in the bodies without one; otherwise why it can't. */
  guessBlocked: string | null
  onGuess: () => void
  onDraw: (body: string) => void
  onAddHole: (outline: number) => void
  onFinish: () => void
  onCancel: () => void
  onEdit: (outline: number | null) => void
  onRemove: (outline: number) => void
  onRemoveHole: (outline: number, hole: number) => void
  onDeleteVertex: () => void
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Silhouettes per body: click out a path and its holes, then drag, insert or delete vertices. */
export default function OutlinesPanel({
  bodies,
  outlines,
  draft,
  editing,
  canDeleteVertex,
  guessBlocked,
  onGuess,
  onDraw,
  onAddHole,
  onFinish,
  onCancel,
  onEdit,
  onRemove,
  onRemoveHole,
  onDeleteVertex,
}: Props) {
  const [picked, setPicked] = useState('')
  const body = bodies?.includes(picked) ? picked : (bodies?.[0] ?? '')

  return (
    <section aria-labelledby="trace-outlines" className="flex flex-col gap-2">
      <h3 id="trace-outlines" className="font-medium">
        Outlines
      </h3>
      {!bodies ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Pick a topology to outline its bodies.
        </p>
      ) : draft ? (
        <div className="flex flex-col gap-1 text-sm">
          <p>
            Click the photo to add {draft.outline === null ? `${draft.body} outline` : 'hole'}{' '}
            vertices: {countVertices(draft.vertices)}.
          </p>
          <div className="flex gap-1">
            <button
              type="button"
              disabled={draft.vertices < MIN_RING}
              onClick={onFinish}
              className={BUTTON}
            >
              Finish
            </button>
            <button type="button" onClick={onCancel} className={BUTTON}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="flex gap-1">
          <select
            aria-label="Outline body"
            value={body}
            onChange={(e) => setPicked(e.target.value)}
            className={FIELD}
          >
            {bodies.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!body}
            onClick={() => onDraw(body)}
            className={`${BUTTON} shrink-0`}
          >
            Draw outline
          </button>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <button
          type="button"
          disabled={guessBlocked !== null || draft !== null}
          onClick={onGuess}
          className={`${BUTTON} self-start`}
        >
          Guess outlines
        </button>
        {guessBlocked !== null && (
          <p className="text-xs text-slate-500 dark:text-slate-400">{guessBlocked}</p>
        )}
      </div>
      {outlines.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {outlines.map((outline, i) => {
            const name = `outline ${i + 1}`
            const holes = outline.holes ?? []
            return (
              <li
                key={i}
                aria-label={`Outline ${i + 1}`}
                className="flex flex-col gap-1 rounded border border-slate-200 p-1 dark:border-slate-700"
              >
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-auto">
                    {outline.body}: {countVertices(outline.path.length)}
                    {holes.length > 0 && `, ${plural(holes.length, 'hole')}`}
                  </span>
                  <button
                    type="button"
                    aria-label={`Edit ${name}`}
                    aria-pressed={editing === i}
                    disabled={draft !== null}
                    onClick={() => onEdit(editing === i ? null : i)}
                    className={BUTTON}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Add hole to ${name}`}
                    disabled={draft !== null}
                    onClick={() => onAddHole(i)}
                    className={BUTTON}
                  >
                    + Hole
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${name}`}
                    onClick={() => onRemove(i)}
                    className="px-1 text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
                  >
                    ×
                  </button>
                </div>
                {holes.map((hole, h) => (
                  <div
                    key={h}
                    className="flex items-center gap-1 pl-3 text-slate-600 dark:text-slate-400"
                  >
                    <span className="mr-auto">
                      Hole {h + 1}: {countVertices(hole.length)}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove hole ${h + 1} of ${name}`}
                      onClick={() => onRemoveHole(i, h)}
                      className="px-1 text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </li>
            )
          })}
        </ul>
      )}
      {editing !== null && (
        <div className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
          <p>
            Drag a square to move a vertex; drag a circle between two to insert one. Click a vertex
            to select it.
          </p>
          <button
            type="button"
            disabled={!canDeleteVertex}
            onClick={onDeleteVertex}
            className={`${BUTTON} self-start`}
          >
            Delete vertex
          </button>
        </div>
      )}
    </section>
  )
}

function countVertices(n: number) {
  return `${n} ${n === 1 ? 'vertex' : 'vertices'}`
}
