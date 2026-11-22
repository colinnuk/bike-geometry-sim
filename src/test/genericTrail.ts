import type { Geometry } from '../geometry/solve'
import type { Suspension } from '../library/bikeSchema'

/** The generic trail seed's Horst 4-bar (210 × 55 shock, ~141 mm of wheel travel). */
export const GENERIC_TRAIL_SUSPENSION: Suspension = {
  points: {
    mainPivot: { x: -55, y: 65 },
    horstPivot: { x: -392, y: 12 },
    rearAxle: { x: -433.964, y: 30 },
    seatstayPivot: { x: -130, y: 345 },
    rockerPivot: { x: -60, y: 330 },
    shockFrameEye: { x: 82, y: 209 },
    shockRockerEye: { x: -53, y: 370 },
  },
  bodies: [
    { id: 'frame', points: ['mainPivot', 'rockerPivot', 'shockFrameEye'] },
    { id: 'chainstay', points: ['mainPivot', 'horstPivot'] },
    { id: 'seatstay', points: ['horstPivot', 'rearAxle', 'seatstayPivot'] },
    { id: 'rocker', points: ['rockerPivot', 'seatstayPivot', 'shockRockerEye'] },
  ],
  shock: { bodyEye: 'shockFrameEye', shaftEye: 'shockRockerEye', eyeToEye: 210, stroke: 55 },
  rearAxle: 'rearAxle',
  caliperBody: 'seatstay',
  drivetrain: { chainring: 32, cogs: [10, 12, 14, 16, 18, 21, 24, 28, 33, 39, 45, 52] },
  chips: [
    {
      id: 'shockMount',
      label: 'Shock mount',
      default: 'high',
      positions: [
        { id: 'high', label: 'High', points: {} },
        // 3 mm further from the rocker eye: about 0.4° slacker and 6 mm lower.
        { id: 'low', label: 'Low', points: { shockFrameEye: { x: 83.9, y: 206.7 } } },
      ],
    },
  ],
}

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
