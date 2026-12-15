import { useState } from 'react'
import type { GuideStep } from '../../tracing/guide'
import { TEMPLATES, type TopologyTemplate } from '../../tracing/templates'
import { BUTTON, FIELD } from './format'
import LinkageDiagram from './LinkageDiagram'

interface Props {
  /** The step shown; null once every step is done or skipped. */
  step: GuideStep | null
  /** Its position, from 1, and how many steps there are. */
  position: number
  total: number
  /** Whether the canvas is armed for `step`. */
  armed: boolean
  /** The template picked, for point steps' diagrams. */
  template: TopologyTemplate | null
  canBack: boolean
  onArm: () => void
  onPhoto: () => void
  onTemplate: (id: string) => void
  onSkip: () => void
  onBack: () => void
}

/** "Next step": walks the trace in order, arming the canvas for each step. */
export default function GuideBar({
  step,
  position,
  total,
  armed,
  template,
  canBack,
  onArm,
  onPhoto,
  onTemplate,
  onSkip,
  onBack,
}: Props) {
  const [picked, setPicked] = useState(TEMPLATES[0]!.id)
  const target =
    step?.kind === 'landmark' ? step.landmark : step?.kind === 'point' ? step.point : null

  return (
    <section
      aria-label="Next step"
      className="flex shrink-0 flex-wrap items-center gap-3 rounded border border-sky-200 bg-sky-50 p-2 text-sm dark:border-sky-800 dark:bg-sky-950"
    >
      {step ? (
        <>
          <span className="text-xs whitespace-nowrap text-slate-500 tabular-nums dark:text-slate-400">
            Step {position} of {total}
          </span>
          {step.kind === 'point' && template && (
            <LinkageDiagram template={template} highlight={step.point} />
          )}
          <div className="flex min-w-40 flex-1 flex-col">
            <p>
              {step.instruction}
              {step.optional && (
                <span className="ml-1 rounded bg-slate-200 px-1 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-300">
                  optional
                </span>
              )}
              {step.done && (
                <span className="ml-1 text-xs text-green-700 dark:text-green-400">done</span>
              )}
            </p>
            {step.kind === 'point' && step.description && (
              <p role="note" className="text-xs text-slate-600 dark:text-slate-400">
                {step.description}
              </p>
            )}
          </div>
          {target !== null && (
            <button type="button" aria-pressed={armed} onClick={onArm} className={BUTTON}>
              Place {target}
            </button>
          )}
          {step.kind === 'photo' && (
            <button type="button" onClick={onPhoto} className={BUTTON}>
              Choose photo
            </button>
          )}
          {step.kind === 'template' && (
            <span className="flex gap-1">
              <select
                aria-label="Template"
                value={picked}
                onChange={(e) => setPicked(e.target.value)}
                className={FIELD}
              >
                {TEMPLATES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => onTemplate(picked)} className={BUTTON}>
                Use template
              </button>
            </span>
          )}
        </>
      ) : (
        <p className="flex-1">Every step is through. Check the fit, then export.</p>
      )}
      <span className="flex gap-1">
        <button type="button" disabled={!canBack} onClick={onBack} className={BUTTON}>
          Back
        </button>
        {step && (
          <button type="button" onClick={onSkip} className={BUTTON}>
            Skip
          </button>
        )}
      </span>
    </section>
  )
}
