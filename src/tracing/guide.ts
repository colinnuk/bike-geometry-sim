/**
 * The "Next step" walkthrough: the order a trace is best done in, and how far
 * along it the project is. Derived from the project and the steps the user
 * skipped, so however a step gets done, the walkthrough follows. Pure.
 */

import { projectTemplate, templatePoints } from './ghosts'
import type { CalibrationLandmark, TraceProject } from './traceSchema'

/** The landmarks calibration needs, in the order they're asked for. */
const CALIBRATION_STEPS: readonly CalibrationLandmark[] = [
  'rearAxle',
  'frontAxle',
  'bb',
  'headTubeTop',
  'headTubeBottom',
]

/** The tyre edges: they help calibration, but it works without them. */
const TYRE_STEPS: readonly CalibrationLandmark[] = [
  'frontTyreTop',
  'frontTyreBottom',
  'rearTyreTop',
  'rearTyreBottom',
]

const LANDMARK_INSTRUCTIONS: Record<CalibrationLandmark, string> = {
  rearAxle: 'Click the centre of the rear axle.',
  frontAxle: 'Click the centre of the front axle.',
  bb: 'Click the centre of the bottom bracket.',
  headTubeTop: 'Click the top of the head tube, on its centre line.',
  headTubeBottom: 'Click the bottom of the head tube, on its centre line.',
  shockBodyEye: 'Click the centre of the shock body eye.',
  shockShaftEye: 'Click the centre of the shock shaft eye.',
  frontTyreTop: 'Click the top of the front tyre, above the axle.',
  frontTyreBottom: 'Click where the front tyre meets the ground, below the axle.',
  rearTyreTop: 'Click the top of the rear tyre, above the axle.',
  rearTyreBottom: 'Click where the rear tyre meets the ground, below the axle.',
}

interface StepState {
  /** Stable across renders: `photo`, `template`, `landmark:<name>` or `point:<name>`. */
  id: string
  instruction: string
  /** Optional steps help but aren't needed for a working trace. */
  optional: boolean
  /** Its photo loaded, landmark or point placed or typed, or template picked. */
  done: boolean
  skipped: boolean
}

export type GuideStep = StepState &
  (
    | { kind: 'photo' }
    | { kind: 'landmark'; landmark: CalibrationLandmark }
    | { kind: 'template' }
    | { kind: 'point'; point: string; description: string | null }
  )

/**
 * Every step of the walkthrough in order: load the photo, the calibration
 * landmarks, the optional tyre edges, pick a template, then each of its points.
 */
export function guideSteps(project: TraceProject, skipped: readonly string[]): GuideStep[] {
  const isSkipped = new Set(skipped)
  const state = (id: string, instruction: string, done: boolean, optional = false) => ({
    id,
    instruction,
    optional,
    done,
    skipped: isSkipped.has(id),
  })
  const landmark = (name: CalibrationLandmark, optional: boolean): GuideStep => ({
    ...state(
      `landmark:${name}`,
      LANDMARK_INSTRUCTIONS[name],
      Object.hasOwn(project.calibration.landmarks, name),
      optional,
    ),
    kind: 'landmark',
    landmark: name,
  })
  const template = projectTemplate(project)
  return [
    {
      ...state('photo', 'Load a side-on photo of the bike.', project.photo !== null),
      kind: 'photo',
    },
    ...CALIBRATION_STEPS.map((name) => landmark(name, false)),
    ...TYRE_STEPS.map((name) => landmark(name, true)),
    {
      ...state('template', 'Pick the template closest to its linkage.', template !== null),
      kind: 'template',
    },
    ...templatePoints(project).map((point): GuideStep => ({
      ...state(
        `point:${point}`,
        `Place ${point}.`,
        Object.hasOwn(project.points, point) || Object.hasOwn(project.typed, point),
      ),
      kind: 'point',
      point,
      description: template?.pointDescriptions[point] ?? null,
    })),
  ]
}

/** The first step neither done nor skipped; null once there are none. */
export function currentStep(steps: readonly GuideStep[]): GuideStep | null {
  return steps.find((s) => !s.done && !s.skipped) ?? null
}

/** Where the user is in the walkthrough; held by the UI, not saved with the trace. */
export interface GuideNav {
  skipped: readonly string[]
  /** A step gone back to, shown instead of the current one; null to follow the current step. */
  visiting: string | null
}

/** The step to show: the one gone back to while it's still a step, otherwise the current one. */
export function shownStep(project: TraceProject, nav: GuideNav): GuideStep | null {
  const steps = guideSteps(project, nav.skipped)
  return steps.find((s) => s.id === nav.visiting) ?? currentStep(steps)
}

/** Shows `target`, by following the current step when it's that one. */
function show(project: TraceProject, skipped: readonly string[], target: string | null): GuideNav {
  const current = currentStep(guideSteps(project, skipped))
  return { skipped, visiting: target === current?.id ? null : target }
}

/**
 * Moves past the shown step: skipping it unless it's done, then on to the
 * current step, or from a step gone back to, to the next one if that's done too.
 */
export function skipStep(project: TraceProject, nav: GuideNav): GuideNav {
  const steps = guideSteps(project, nav.skipped)
  const shown = shownStep(project, nav)
  if (!shown) return nav
  const skipped = shown.done || shown.skipped ? nav.skipped : [...nav.skipped, shown.id]
  const next = steps[steps.findIndex((s) => s.id === shown.id) + 1]
  return show(project, skipped, nav.visiting !== null && next?.done ? next.id : null)
}

/** Goes back to the step before the shown one (the last, once all are through), unskipping it. */
export function backStep(project: TraceProject, nav: GuideNav): GuideNav {
  const steps = guideSteps(project, nav.skipped)
  const shown = shownStep(project, nav)
  const at = shown ? steps.findIndex((s) => s.id === shown.id) : steps.length
  const previous = steps[at - 1]
  if (!previous) return nav
  return show(
    project,
    nav.skipped.filter((id) => id !== previous.id),
    previous.id,
  )
}
