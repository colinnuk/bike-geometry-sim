import type { Geometry, InputField } from '../geometry/solve'

/** Every input edited with a slider + number field (rims use a select). */
export type NumericField = Exclude<InputField, 'frontRim' | 'rearRim'>

export interface FieldConfig {
  label: string
  min: number
  max: number
  step: number
  /** 'T' is teeth. */
  unit: 'mm' | '°' | '%' | 'T' | 'kg' | 'lb/in' | 'psi' | ''
}

export const FIELDS: Record<NumericField, FieldConfig> = {
  stack: { label: 'Stack', min: 450, max: 750, step: 1, unit: 'mm' },
  reach: { label: 'Reach', min: 300, max: 600, step: 1, unit: 'mm' },
  headAngle: { label: 'Head angle', min: 60, max: 75, step: 0.1, unit: '°' },
  seatAngle: { label: 'Seat angle', min: 65, max: 82, step: 0.1, unit: '°' },
  headTubeLength: { label: 'Head tube', min: 60, max: 250, step: 1, unit: 'mm' },
  seatTubeLength: { label: 'Seat tube', min: 300, max: 650, step: 1, unit: 'mm' },
  chainstayLength: { label: 'Chainstay', min: 380, max: 500, step: 1, unit: 'mm' },
  bbDrop: { label: 'BB drop', min: -20, max: 90, step: 1, unit: 'mm' },
  axleToCrown: { label: 'Axle to crown', min: 350, max: 650, step: 1, unit: 'mm' },
  offset: { label: 'Fork offset', min: 30, max: 60, step: 1, unit: 'mm' },
  lowerHeadsetStack: { label: 'Lower headset stack', min: 0, max: 40, step: 1, unit: 'mm' },
  frontTyreWidth: { label: 'Front tyre width', min: 23, max: 75, step: 1, unit: 'mm' },
  rearTyreWidth: { label: 'Rear tyre width', min: 23, max: 75, step: 1, unit: 'mm' },
}

/** Clamp to the field's range and snap to its step. */
export function clampToField(field: NumericField, value: number): number {
  return clampToConfig(FIELDS[field], value)
}

/** Clamp to the config's range and snap to its step. */
export function clampToConfig({ min, max, step }: FieldConfig, value: number): number {
  const snapped = min + Math.round((value - min) / step) * step
  const decimals = (String(step).split('.')[1] ?? '').length
  return Number(Math.min(max, Math.max(min, snapped)).toFixed(decimals))
}

export function getField(geometry: Geometry, field: NumericField): number {
  const { frame, fork, wheels } = geometry
  switch (field) {
    case 'axleToCrown':
    case 'offset':
      return fork[field]
    case 'lowerHeadsetStack':
      return fork.lowerHeadsetStack ?? 0
    case 'frontTyreWidth':
      return wheels.front.tyreWidth
    case 'rearTyreWidth':
      return wheels.rear.tyreWidth
    default:
      return frame[field]
  }
}

export function setField(geometry: Geometry, field: NumericField, value: number): Geometry {
  const { frame, fork, wheels } = geometry
  switch (field) {
    case 'axleToCrown':
    case 'offset':
    case 'lowerHeadsetStack':
      return { ...geometry, fork: { ...fork, [field]: value } }
    case 'frontTyreWidth':
      return { ...geometry, wheels: { ...wheels, front: { ...wheels.front, tyreWidth: value } } }
    case 'rearTyreWidth':
      return { ...geometry, wheels: { ...wheels, rear: { ...wheels.rear, tyreWidth: value } } }
    default:
      return { ...geometry, frame: { ...frame, [field]: value } }
  }
}
