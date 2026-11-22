import InputControl from './InputControl'

interface Props {
  /** Fork travel in mm, or null for a rigid fork. */
  forkTravel: number | null
  frontTravel: number
  onFrontTravel: (value: number) => void
}

/** Suspension sliders; only the ends the bike has. Rigid bikes get nothing. */
export default function TravelControls({ forkTravel, frontTravel, onFrontTravel }: Props) {
  if (forkTravel === null) return null
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 text-sm font-semibold">Travel</legend>
      <InputControl
        config={{ label: 'Front travel', min: 0, max: forkTravel, step: 1, unit: 'mm' }}
        value={frontTravel}
        onChange={onFrontTravel}
      />
    </fieldset>
  )
}
