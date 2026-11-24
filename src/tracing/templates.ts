/**
 * Starting topologies for tracing: each a linkage with plausible point
 * positions for a 29er that assembles and sweeps, so an author drags points
 * onto the photo instead of building bodies from scratch.
 */

import type { Point } from '../geometry/solve'
import type { Suspension } from '../library/bikeSchema'
import type { Topology } from './traceSchema'

export interface TopologyTemplate {
  id: string
  label: string
  description: string
  topology: Topology
  /** Default positions in mm (BB at the origin, y up), at top-out. */
  points: Record<string, Point>
  /** Where `points` put the rear axle, as the frame numbers that match it. */
  rearAxle: { chainstayLength: number; bbDrop: number }
  drivetrain: Suspension['drivetrain']
}

const XC_DRIVETRAIN = { chainring: 34, cogs: [10, 12, 14, 16, 18, 21, 24, 28, 33, 39, 45, 51] }
const TRAIL_DRIVETRAIN = { chainring: 32, cogs: [10, 12, 14, 16, 18, 21, 24, 28, 33, 39, 45, 52] }
const DH_DRIVETRAIN = { chainring: 34, cogs: [11, 12, 13, 15, 17, 19, 22] }

export const TEMPLATES: readonly TopologyTemplate[] = [
  {
    id: 'single-pivot',
    label: 'Single pivot (flex stay)',
    description:
      'A main pivot and flex stays (a pivot near the dropout); the seatstay drives the shock, guided by a rocker link. The generic XC.',
    points: {
      mainPivot: { x: -1.6, y: 82.1 },
      shockFrameEye: { x: 184.1, y: 398.5 },
      flexPivot: { x: -397.9, y: 72.9 },
      rockerFrame: { x: -6.1, y: 239.1 },
      rockerYoke: { x: -80.2, y: 256.8 },
      yokeSeatstay: { x: -64.1, y: 247.9 },
      shockYokeEye: { x: 4.5, y: 289.6 },
      rearAxle: { x: -438, y: 42 },
    },
    topology: {
      bodies: [
        { id: 'frame', points: ['mainPivot', 'rockerFrame', 'shockFrameEye'] },
        { id: 'swingarm', points: ['mainPivot', 'rearAxle', 'flexPivot'] },
        { id: 'seatstay', points: ['flexPivot', 'yokeSeatstay', 'rockerYoke', 'shockYokeEye'] },
        { id: 'rocker', points: ['rockerFrame', 'rockerYoke'] },
      ],
      shock: { bodyEye: 'shockFrameEye', shaftEye: 'shockYokeEye', eyeToEye: 210, stroke: 50 },
      rearAxle: 'rearAxle',
      caliperBody: 'swingarm',
    },
    rearAxle: { chainstayLength: 440, bbDrop: 42 },
    drivetrain: XC_DRIVETRAIN,
  },
  {
    id: 'plain-single-pivot',
    label: 'Single pivot',
    description: 'One swingarm on a main pivot, driving the shock directly.',
    points: {
      mainPivot: { x: -40, y: 75 },
      rearAxle: { x: -439.289, y: 25 },
      shockSwingarmEye: { x: -40, y: 260 },
      shockFrameEye: { x: 186.506, y: 299.939 },
    },
    topology: {
      bodies: [
        { id: 'frame', points: ['mainPivot', 'shockFrameEye'] },
        { id: 'swingarm', points: ['mainPivot', 'rearAxle', 'shockSwingarmEye'] },
      ],
      shock: { bodyEye: 'shockFrameEye', shaftEye: 'shockSwingarmEye', eyeToEye: 230, stroke: 65 },
      rearAxle: 'rearAxle',
      caliperBody: 'swingarm',
    },
    rearAxle: { chainstayLength: 440, bbDrop: 25 },
    drivetrain: TRAIL_DRIVETRAIN,
  },
  {
    id: 'horst-4-bar',
    label: 'Horst 4-bar',
    description: 'Chainstay pivot ahead of the axle; a rocker drives the shock. The generic Trail.',
    points: {
      mainPivot: { x: -55, y: 65 },
      horstPivot: { x: -392, y: 12 },
      rearAxle: { x: -433.964, y: 30 },
      seatstayPivot: { x: -148.9, y: 344.8 },
      rockerPivot: { x: -40, y: 318.5 },
      shockFrameEye: { x: 131.3, y: 243.9 },
      shockRockerEye: { x: -29.6, y: 378.9 },
    },
    topology: {
      bodies: [
        { id: 'frame', points: ['mainPivot', 'rockerPivot', 'shockFrameEye'] },
        { id: 'chainstay', points: ['mainPivot', 'horstPivot'] },
        { id: 'seatstay', points: ['horstPivot', 'rearAxle', 'seatstayPivot'] },
        { id: 'rocker', points: ['rockerPivot', 'seatstayPivot', 'shockRockerEye'] },
      ],
      shock: { bodyEye: 'shockFrameEye', shaftEye: 'shockRockerEye', eyeToEye: 210, stroke: 55 },
      rearAxle: 'rearAxle',
      caliperBody: 'seatstay',
    },
    rearAxle: { chainstayLength: 435, bbDrop: 30 },
    drivetrain: TRAIL_DRIVETRAIN,
  },
  {
    id: 'short-link',
    label: 'Short-link VPP / DW',
    description: 'A rigid rear triangle on two short counter-rotating links.',
    points: {
      lowerLinkFrame: { x: 23.1, y: 43.6 },
      lowerLinkRear: { x: -39.6, y: 42.9 },
      upperLinkFrame: { x: -39, y: 249.9 },
      upperLinkRear: { x: -97, y: 313.6 },
      rearAxle: { x: -439.836, y: 12 },
      shockLinkEye: { x: 3.1, y: 280.1 },
      shockFrameEye: { x: 56.011, y: 56.269 },
    },
    topology: {
      bodies: [
        { id: 'frame', points: ['lowerLinkFrame', 'upperLinkFrame', 'shockFrameEye'] },
        { id: 'lowerLink', points: ['lowerLinkFrame', 'lowerLinkRear'] },
        { id: 'upperLink', points: ['upperLinkFrame', 'upperLinkRear', 'shockLinkEye'] },
        { id: 'rearTriangle', points: ['lowerLinkRear', 'upperLinkRear', 'rearAxle'] },
      ],
      shock: { bodyEye: 'shockFrameEye', shaftEye: 'shockLinkEye', eyeToEye: 230, stroke: 65 },
      rearAxle: 'rearAxle',
      caliperBody: 'rearTriangle',
    },
    rearAxle: { chainstayLength: 440, bbDrop: 12 },
    drivetrain: TRAIL_DRIVETRAIN,
  },
  {
    id: 'six-bar',
    label: '6-bar',
    description: 'A Horst 4-bar whose rocker drives the shock through a drop link and shock link.',
    points: {
      mainPivot: { x: -50, y: 70 },
      horstPivot: { x: -395, y: 10 },
      rearAxle: { x: -439.289, y: 25 },
      seatstayPivot: { x: -130, y: 350 },
      rockerPivot: { x: -60, y: 335 },
      rockerDrive: { x: -65.5, y: 366.4 },
      dropLinkLower: { x: 40.8, y: 348 },
      shockLinkPivot: { x: -28, y: 290 },
      shockLinkEye: { x: 16.8, y: 351.7 },
      shockFrameEye: { x: 165.502, y: 210.587 },
    },
    topology: {
      bodies: [
        { id: 'frame', points: ['mainPivot', 'rockerPivot', 'shockLinkPivot', 'shockFrameEye'] },
        { id: 'chainstay', points: ['mainPivot', 'horstPivot'] },
        { id: 'seatstay', points: ['horstPivot', 'rearAxle', 'seatstayPivot'] },
        { id: 'rocker', points: ['rockerPivot', 'seatstayPivot', 'rockerDrive'] },
        { id: 'dropLink', points: ['rockerDrive', 'dropLinkLower'] },
        { id: 'shockLink', points: ['shockLinkPivot', 'dropLinkLower', 'shockLinkEye'] },
      ],
      shock: { bodyEye: 'shockFrameEye', shaftEye: 'shockLinkEye', eyeToEye: 205, stroke: 60 },
      rearAxle: 'rearAxle',
      caliperBody: 'seatstay',
    },
    rearAxle: { chainstayLength: 440, bbDrop: 25 },
    drivetrain: TRAIL_DRIVETRAIN,
  },
  {
    id: 'high-pivot-idler',
    label: 'High pivot + idler',
    description: 'A high main pivot with an idler beside it on the frame; a link drives a rocker.',
    points: {
      mainPivot: { x: -15, y: 195 },
      idler: { x: -15, y: 180 },
      rearAxle: { x: -449.555, y: 20 },
      swingarmLink: { x: -166.2, y: 216.5 },
      rockerPivot: { x: -23.9, y: 315.6 },
      rockerLink: { x: -113.4, y: 324.1 },
      shockRockerEye: { x: 43.6, y: 405.2 },
      shockFrameEye: { x: 95.7, y: 160.7 },
    },
    topology: {
      bodies: [
        { id: 'frame', points: ['mainPivot', 'idler', 'rockerPivot', 'shockFrameEye'] },
        { id: 'swingarm', points: ['mainPivot', 'rearAxle', 'swingarmLink'] },
        { id: 'link', points: ['swingarmLink', 'rockerLink'] },
        { id: 'rocker', points: ['rockerPivot', 'rockerLink', 'shockRockerEye'] },
      ],
      shock: { bodyEye: 'shockFrameEye', shaftEye: 'shockRockerEye', eyeToEye: 250, stroke: 75 },
      rearAxle: 'rearAxle',
      caliperBody: 'swingarm',
      idler: { point: 'idler', body: 'frame', teeth: 16 },
    },
    rearAxle: { chainstayLength: 450, bbDrop: 20 },
    drivetrain: DH_DRIVETRAIN,
  },
  {
    id: 'jackshaft',
    label: 'Jackshaft',
    description:
      'A high-pivot downhill linkage whose cranks drive a frame jackshaft; the shaft drives the main chain.',
    points: {
      mainPivot: { x: -15, y: 195 },
      jackshaft: { x: -40, y: 160 },
      rearAxle: { x: -449.555, y: 20 },
      swingarmLink: { x: -166.2, y: 216.5 },
      rockerPivot: { x: -23.9, y: 315.6 },
      rockerLink: { x: -113.4, y: 324.1 },
      shockRockerEye: { x: 43.6, y: 405.2 },
      shockFrameEye: { x: 95.7, y: 160.7 },
    },
    topology: {
      bodies: [
        { id: 'frame', points: ['mainPivot', 'rockerPivot', 'shockFrameEye', 'jackshaft'] },
        { id: 'swingarm', points: ['mainPivot', 'rearAxle', 'swingarmLink'] },
        { id: 'link', points: ['swingarmLink', 'rockerLink'] },
        { id: 'rocker', points: ['rockerPivot', 'rockerLink', 'shockRockerEye'] },
      ],
      shock: { bodyEye: 'shockFrameEye', shaftEye: 'shockRockerEye', eyeToEye: 250, stroke: 75 },
      rearAxle: 'rearAxle',
      caliperBody: 'swingarm',
      jackshaft: { point: 'jackshaft', body: 'frame', inputTeeth: 20, outputTeeth: 16 },
    },
    rearAxle: { chainstayLength: 450, bbDrop: 20 },
    drivetrain: { chainring: 30, cogs: DH_DRIVETRAIN.cogs },
  },
]

/** The template as a suspension block at its default positions. */
export function templateSuspension(template: TopologyTemplate): Suspension {
  return { ...template.topology, points: template.points, drivetrain: template.drivetrain }
}
