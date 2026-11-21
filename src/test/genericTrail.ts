import type { Geometry } from '../geometry/solve'

/** Generic trail bike (size M) (test fixture; matches the seed library file). */
export const GENERIC_TRAIL: Geometry = {
  frame: {
    stack: 625,
    reach: 470,
    headAngle: 64.5,
    seatAngle: 77,
    headTubeLength: 110,
    seatTubeLength: 430,
    chainstayLength: 435,
    bbDrop: 30,
  },
  fork: { axleToCrown: 571, offset: 44, lowerHeadsetStack: 0 },
  wheels: {
    front: { rim: '29', tyreWidth: 61 },
    rear: { rim: '29', tyreWidth: 61 },
  },
}
