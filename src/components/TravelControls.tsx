import InputControl from './InputControl'

interface Props {
  /** Fork travel in mm, or null for a rigid fork. */
  forkTravel: number | null
  frontTravel: number
  onFrontTravel: (value: number) => void
  /** Shock stroke in mm, or null without a rear linkage. */
  shockStroke: number | null
  rearStroke: number
  onRearStroke: (value: number) => void
  linkTravel: boolean
  onLinkTravel: (value: boolean) => void
  playing: boolean
  onPlaying: (value: boolean) => void
  /** Whether the drawing shows the rear's virtual pivot; offered only with a rear linkage. */
  showVirtualPivot: boolean
  onShowVirtualPivot: (value: boolean) => void
}

/** Linked or animated travel lands between steps; show it to 0.1 mm. */
function shown(value: number) {
  return Number(value.toFixed(1))
}

/** Suspension sliders; only the ends the bike has. Rigid bikes get nothing. */
export default function TravelControls({
  forkTravel,
  frontTravel,
  onFrontTravel,
  shockStroke,
  rearStroke,
  onRearStroke,
  linkTravel,
  onLinkTravel,
  playing,
  onPlaying,
  showVirtualPivot,
  onShowVirtualPivot,
}: Props) {
  if (forkTravel === null && shockStroke === null) return null
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 text-sm font-semibold">Travel</legend>
      <div className="flex items-center justify-between gap-2">
        {/* Linking needs two ends; a hardtail only has the fork. */}
        {forkTravel !== null && shockStroke !== null ? (
          <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={linkTravel}
              onChange={(e) => onLinkTravel(e.target.checked)}
            />
            Link travel
          </label>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={() => onPlaying(!playing)}
          className="w-16 rounded border border-slate-300 px-2 py-0.5 text-sm hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800"
        >
          {playing ? 'Pause' : 'Play'}
        </button>
      </div>
      {shockStroke !== null && (
        <InputControl
          config={{ label: 'Rear travel', min: 0, max: shockStroke, step: 0.5, unit: 'mm' }}
          value={shown(rearStroke)}
          onChange={onRearStroke}
        />
      )}
      {forkTravel !== null && (
        <InputControl
          config={{ label: 'Front travel', min: 0, max: forkTravel, step: 1, unit: 'mm' }}
          value={shown(frontTravel)}
          onChange={onFrontTravel}
        />
      )}
      {shockStroke !== null && (
        <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
          <input
            type="checkbox"
            checked={showVirtualPivot}
            onChange={(e) => onShowVirtualPivot(e.target.checked)}
          />
          Show virtual pivot
        </label>
      )}
    </fieldset>
  )
}
