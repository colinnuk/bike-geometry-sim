import { describe, expect, it } from 'vitest'
import { initWorkingCopy, workingCopyReducer } from '../editing/workingCopy'
import { GENERIC_TRAIL, GENERIC_TRAIL_SUSPENSION } from '../test/genericTrail'
import { livePose, pedalling, travelEnvelope } from './appState'

describe('an invalid geometry edit', () => {
  /** The trail bike with a 29" front tyre on a fork only short enough for a 26" rim. */
  function brokenTrail() {
    const small = initWorkingCopy(
      {
        ...GENERIC_TRAIL,
        wheels: { ...GENERIC_TRAIL.wheels, front: { ...GENERIC_TRAIL.wheels.front, rim: '26' } },
      },
      GENERIC_TRAIL_SUSPENSION,
    )
    // Stops at the shortest axle-to-crown the 26" tyre clears.
    const short = workingCopyReducer(small, { type: 'setField', field: 'axleToCrown', value: 300 })
    expect(short.error).toBeNull()
    return {
      valid: short,
      broken: workingCopyReducer(short, { type: 'setRim', wheel: 'front', rim: '29' }),
    }
  }

  it('keeps the last valid drawing, linkage included, as a linkage error does', () => {
    const { valid, broken } = brokenTrail()
    expect(broken.error).not.toBeNull()

    const travel = { front: 0, rear: 30 }
    const pose = livePose(broken, travel)
    const last = livePose(valid, travel)
    expect(pose?.linkage).not.toBeNull()
    expect(pose?.linkage).toEqual(last?.linkage)
    expect(pose?.points).toEqual(last?.points)
    expect(pose?.rearWheelTravel).toBe(last?.rearWheelTravel)
  })

  it('keeps the travel envelope and the pedalling stance', () => {
    const { valid, broken } = brokenTrail()
    expect(travelEnvelope(broken)).toEqual(travelEnvelope(valid))
    expect(pedalling(broken, { front: 0, rear: 15 }, null)?.com).toEqual(
      pedalling(valid, { front: 0, rear: 15 }, null)?.com,
    )
  })
})
