import { describe, expect, it } from 'vitest'
import { solve, type Geometry } from '../geometry/solve'
import { defaultAirSpring, type AirSpring } from '../suspension/springs'
import { GENERIC_TRAIL, GENERIC_TRAIL_SUSPENSION } from '../test/genericTrail'
import { setField } from './fields'
import { chipsLocked, initWorkingCopy, withChipSelection, workingCopyReducer } from './workingCopy'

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

describe('chips while the linkage is broken', () => {
  const trail = () => initWorkingCopy(GENERIC_TRAIL, GENERIC_TRAIL_SUSPENSION)
  const breakPivot = () =>
    workingCopyReducer(trail(), { type: 'movePoint', point: 'mainPivot', to: { x: 2000, y: 2000 } })

  it('locks the chips after a pivot edit breaks the linkage', () => {
    const broken = breakPivot()
    expect(broken.linkageError?.cause).toEqual({ kind: 'point', point: 'mainPivot' })
    expect(chipsLocked(broken)).toBe(true)

    const after = withChipSelection(
      broken,
      { shockMount: 'low' },
      { kind: 'chip', chip: 'shockMount' },
    )
    expect(after).toBe(broken)
    expect(after.linkageError?.message).toMatch(/^Point "mainPivot"/)
  })

  it('unlocks them once the pivot is fixed', () => {
    const fixed = workingCopyReducer(breakPivot(), {
      type: 'movePoint',
      point: 'mainPivot',
      to: GENERIC_TRAIL_SUSPENSION.points.mainPivot!,
    })
    expect(chipsLocked(fixed)).toBe(false)
    expect(withChipSelection(fixed, { shockMount: 'low' }).chips).toEqual({ shockMount: 'low' })
  })

  it('leaves the chips free on a working linkage', () => {
    expect(chipsLocked(trail())).toBe(false)
  })
})

describe('setShock: keeping the stroke inside the air chamber', () => {
  // 80 mm of chamber less 6 × 3 cm³ of spacers (≈ 17.7 mm) runs out at about 62.3 mm.
  const air: AirSpring = { ...defaultAirSpring('shock', 55), positiveLength: 80 }
  const withSpring = (spring: AirSpring | undefined) =>
    initWorkingCopy(GENERIC_TRAIL, {
      ...GENERIC_TRAIL_SUSPENSION,
      shock: { ...GENERIC_TRAIL_SUSPENSION.shock, spring },
    })
  const setStroke = (spring: AirSpring | undefined, value: number) =>
    workingCopyReducer(withSpring(spring), { type: 'setShock', field: 'stroke', value }).suspension!
      .shock.stroke

  it('stops a lengthening stroke at the last step the chamber outlasts', () => {
    expect(setStroke(air, 90)).toBe(62)
  })

  it('applies strokes the chamber takes unchanged', () => {
    expect(setStroke(air, 60)).toBe(60)
  })

  it('only range-clamps a coil shock', () => {
    expect(setStroke(undefined, 90)).toBe(90)
  })
})
