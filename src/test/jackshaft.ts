import type { Geometry } from '../geometry/solve'
import type { BikeFile, Suspension } from '../library/bikeSchema'

/**
 * Test-only jackshaft downhill bike (not a library bike): the generic
 * downhill seed's high-pivot linkage with its idler replaced by a jackshaft
 * just behind and below the main pivot. The chainring drives a short primary
 * chain to the jackshaft's input sprocket; its output sprocket drives the
 * main chain to the cog.
 */
export const JACKSHAFT_GEOMETRY: Geometry = {
  frame: {
    stack: 630,
    reach: 465,
    headAngle: 63,
    seatAngle: 77,
    headTubeLength: 115,
    seatTubeLength: 400,
    chainstayLength: 450,
    bbDrop: 20,
  },
  fork: { axleToCrown: 598, offset: 52, lowerHeadsetStack: 0, travel: 200 },
  wheels: {
    front: { rim: '29', tyreWidth: 62 },
    rear: { rim: '29', tyreWidth: 62 },
  },
}

/** The jackshaft on the frame, or (`body: 'swingarm'`) on the swingarm, where its primary chain grows. */
export function jackshaftSuspension(body: 'frame' | 'swingarm' = 'frame'): Suspension {
  return {
    points: {
      mainPivot: { x: -15, y: 195 },
      jackshaft: body === 'frame' ? { x: -40, y: 160 } : { x: -70, y: 175 },
      rearAxle: { x: -449.555, y: 20 },
      swingarmLink: { x: -166.2, y: 216.5 },
      rockerPivot: { x: -23.9, y: 315.6 },
      rockerLink: { x: -113.4, y: 324.1 },
      shockRockerEye: { x: 43.6, y: 405.2 },
      shockFrameEye: { x: 95.7, y: 160.7 },
    },
    bodies: [
      {
        id: 'frame',
        points: [
          'mainPivot',
          'rockerPivot',
          'shockFrameEye',
          ...(body === 'frame' ? ['jackshaft'] : []),
        ],
      },
      {
        id: 'swingarm',
        points: [
          'mainPivot',
          'rearAxle',
          'swingarmLink',
          ...(body === 'swingarm' ? ['jackshaft'] : []),
        ],
      },
      { id: 'link', points: ['swingarmLink', 'rockerLink'] },
      { id: 'rocker', points: ['rockerPivot', 'rockerLink', 'shockRockerEye'] },
    ],
    shock: {
      bodyEye: 'shockFrameEye',
      shaftEye: 'shockRockerEye',
      eyeToEye: 250,
      stroke: 75,
      spring: { type: 'coil' },
    },
    rearAxle: 'rearAxle',
    caliperBody: 'swingarm',
    jackshaft: { point: 'jackshaft', body, inputTeeth: 20, outputTeeth: 16 },
    drivetrain: { chainring: 30, cogs: [11, 12, 13, 15, 17, 19, 22] },
    chips: [
      {
        id: 'progression',
        label: 'Progression',
        default: 'standard',
        positions: [
          { id: 'standard', label: 'Standard', points: {} },
          { id: 'progressive', label: 'Progressive', points: { shockFrameEye: { x: 80, y: 150 } } },
        ],
      },
    ],
  }
}

/** The fixture as a bike file: a frame jackshaft (default) and a swingarm one. */
export const JACKSHAFT_BIKE: BikeFile = {
  $schema: '/schema/bike.schema.json',
  schemaVersion: 1,
  brand: 'Test',
  model: 'Jackshaft',
  year: null,
  size: 'M',
  category: 'downhill',
  source: {
    url: null,
    notes:
      'Test-only fixture: the generic downhill linkage with a jackshaft in place of its idler.',
  },
  defaultConfiguration: 'frame',
  configurations: [
    {
      id: 'frame',
      label: 'Frame jackshaft',
      ...JACKSHAFT_GEOMETRY,
      suspension: jackshaftSuspension('frame'),
    },
    {
      id: 'swingarm',
      label: 'Swingarm jackshaft',
      ...JACKSHAFT_GEOMETRY,
      suspension: jackshaftSuspension('swingarm'),
    },
  ],
}
