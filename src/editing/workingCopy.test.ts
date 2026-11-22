import { describe, expect, it } from 'vitest'
import { solve, type Geometry } from '../geometry/solve'
import { setField } from './fields'
import { initWorkingCopy, workingCopyReducer } from './workingCopy'

/** The generic road seed: its front tyre clears the down tube with little to spare. */
const ROAD: Geometry = {
  frame: {
    stack: 560,
    reach: 385,
    headAngle: 73,
    seatAngle: 73.5,
    headTubeLength: 150,
    seatTubeLength: 520,
    chainstayLength: 410,
    bbDrop: 70,
  },
  fork: { axleToCrown: 375, offset: 45, lowerHeadsetStack: 15 },
  wheels: { front: { rim: '29', tyreWidth: 28 }, rear: { rim: '29', tyreWidth: 28 } },
}

describe('setField: keeping the front tyre out of the frame', () => {
  it('stops a shrinking axle-to-crown where the tyre still clears', () => {
    const state = workingCopyReducer(initWorkingCopy(ROAD), {
      type: 'setField',
      field: 'axleToCrown',
      value: 350,
    })

    const clamped = state.geometry.fork.axleToCrown
    expect(state.error).toBeNull()
    expect(clamped).toBeGreaterThan(350)
    expect(clamped).toBeLessThan(375)
    // One step further and the tyre would hit the down tube.
    const further = solve(setField(ROAD, 'axleToCrown', clamped - 1))
    expect(further).toMatchObject({
      ok: false,
      error: { message: expect.stringMatching(/down tube/) },
    })
  })

  it('stops a widening tyre where it still clears', () => {
    const state = workingCopyReducer(initWorkingCopy(ROAD), {
      type: 'setField',
      field: 'frontTyreWidth',
      value: 75,
    })

    const width = state.geometry.wheels.front.tyreWidth
    expect(state.error).toBeNull()
    expect(width).toBeGreaterThan(28)
    expect(solve(setField(ROAD, 'frontTyreWidth', width + 1)).ok).toBe(false)
  })

  it('applies edits that fit unchanged', () => {
    const state = workingCopyReducer(initWorkingCopy(ROAD), {
      type: 'setField',
      field: 'axleToCrown',
      value: 400,
    })

    expect(state.geometry.fork.axleToCrown).toBe(400)
  })

  it('only range-clamps while the geometry is already invalid', () => {
    const broken = setField(ROAD, 'axleToCrown', 340)
    expect(solve(broken).ok).toBe(false)

    const state = workingCopyReducer(initWorkingCopy(broken), {
      type: 'setField',
      field: 'axleToCrown',
      value: 345,
    })

    expect(state.geometry.fork.axleToCrown).toBe(350)
    expect(state.error).not.toBeNull()
  })
})
