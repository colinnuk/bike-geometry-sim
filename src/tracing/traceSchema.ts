/**
 * Tracing project format: everything needed to turn a side-on photo plus
 * published numbers into a bike file, and to re-fit it later. Committed per
 * real bike at `tracing/<brand>/<model-year>/<size>.trace.json`; the photo
 * itself stays out of git and is identified by `photo`.
 *
 * Pixel coordinates are the photo's own: origin top-left, x right, y down.
 * Millimetre coordinates are the bike file's: BB at the origin, x forward, y up.
 *
 * Only type imports from the app here (bar the schema module), so Node can run the schema scripts directly with type stripping.
 */
import { z } from 'zod'
import {
  categorySchema,
  forkFields,
  frameSchema,
  pointSchema,
  provenanceSchema,
  publishedSchema,
  suspensionFields,
  wheelSchema,
} from '../library/bikeSchema.ts'

export const TRACE_VERSION = 2
export const TRACE_SCHEMA_URL = '/schema/trace.schema.json'

/** Photo features clicked to scale and level the photo. */
export const CALIBRATION_LANDMARKS = [
  'rearAxle',
  'frontAxle',
  'bb',
  'headTubeTop',
  'headTubeBottom',
  'shockBodyEye',
  'shockShaftEye',
  'frontTyreTop',
  'frontTyreBottom',
  'rearTyreTop',
  'rearTyreBottom',
] as const
export type CalibrationLandmark = (typeof CALIBRATION_LANDMARKS)[number]

/**
 * Known dimensions, each measured in the photo between two landmarks. The
 * wheelbase isn't one: calibration takes it from the published geometry.
 */
export const DIMENSION_ENDS = {
  chainstay: ['rearAxle', 'bb'],
  eyeToEye: ['shockBodyEye', 'shockShaftEye'],
  frontTyreDiameter: ['frontTyreTop', 'frontTyreBottom'],
  rearTyreDiameter: ['rearTyreTop', 'rearTyreBottom'],
} as const satisfies Record<string, readonly [CalibrationLandmark, CalibrationLandmark]>
export type Dimension = keyof typeof DIMENSION_ENDS

const px = pointSchema.describe('Photo pixels: origin top-left, y down.')
const mm = pointSchema.describe('Bike mm: BB at the origin, x forward, y up.')
const name = z.string().min(1)
const length = z.number().positive()

export const photoSchema = z.strictObject({
  url: z.url().nullable().describe('Where the photo was published, if known.'),
  filename: z.string().min(1),
  width: z.int().positive().describe('Pixels.'),
  height: z.int().positive().describe('Pixels.'),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/, 'A lowercase hex SHA-256')
    .describe('Of the file as loaded, to find and verify the right image.'),
})

export const calibrationSchema = z.strictObject({
  landmarks: z.partialRecord(z.enum(CALIBRATION_LANDMARKS), px),
  dimensions: z
    .strictObject({
      chainstay: length.optional(),
      eyeToEye: length.optional(),
      frontTyreDiameter: length
        .optional()
        .describe(
          'Front tyre outer diameter (ground to top of tyre, not the rim size). ' +
            'Absent: estimated from the rim and tyre width.',
        ),
      rearTyreDiameter: length
        .optional()
        .describe(
          'Rear tyre outer diameter (ground to top of tyre, not the rim size). ' +
            'Absent: estimated from the rim and tyre width.',
        ),
    })
    .describe(
      'Published or measured lengths (mm) between landmark pairs. The axles are also ' +
        'measured against geometry.published.wheelbase.',
    ),
  geometry: z
    .strictObject({
      size: z
        .string()
        .min(1)
        .optional()
        .describe('Its size as the geometry table names it, e.g. "L".'),
      frame: frameSchema,
      fork: forkFields,
      wheels: z.strictObject({ front: wheelSchema, rear: wheelSchema }),
    })
    .optional()
    .describe(
      'The photographed bike, when it is not the one traced (another size or wheel setup). ' +
        'Landmarks are placed from it, and outlines anchored in it so they stretch to the traced bike.',
    ),
})

export const constraintSchema = z
  .strictObject({
    a: name,
    b: name,
    length: length.describe('mm'),
    tolerance: length.describe('mm; how far the fit may miss the length, roughly.'),
  })
  .describe('A known distance between two points, e.g. a link length.')

const { shock, rearAxle, caliperBody, idler, jackshaft, chips, drivetrain } = suspensionFields

/**
 * The bodies as a trace holds them while it's worked on: a body may have
 * fewer than 2 points for now. The bike file export checks the linkage is whole.
 */
const bodies = z
  .array(z.strictObject({ id: name, points: z.array(name) }))
  .describe(suspensionFields.bodies.description ?? 'Rigid bodies.')

export const topologySchema = z
  .strictObject({ bodies, shock, rearAxle, caliperBody, idler, jackshaft, chips })
  .describe('The suspension block without its points, outlines, provenance or drivetrain.')

export const outlineVertexSchema = px.extend({
  anchors: z
    .tuple([name, name])
    .optional()
    .describe(
      'Anchors the vertex to this pair on export instead of its nearest. Give every vertex along an edge that must stretch as one line, such as a tube, the same pair.',
    ),
})

const ring = z.array(outlineVertexSchema).min(3, 'An outline needs at least 3 vertices')

export const pxOutlineSchema = z.strictObject({
  body: name,
  path: ring,
  holes: z.array(ring).optional(),
})

export const traceGeometrySchema = z.strictObject({
  frame: frameSchema,
  // Unchecked against its travel until the bike file is exported.
  fork: forkFields,
  wheels: z.strictObject({ front: wheelSchema, rear: wheelSchema }),
  published: publishedSchema.optional(),
  drivetrain,
})

export const traceProjectSchema = z
  .strictObject({
    $schema: z.string().optional(),
    traceVersion: z.literal(TRACE_VERSION),
    bike: z.strictObject({
      brand: name,
      model: name,
      year: z.int().min(1900).max(2100).nullable(),
      size: name,
      category: categorySchema,
      source: z.strictObject({ url: z.url().nullable(), notes: z.string().nullable() }),
    }),
    configuration: z.strictObject({ id: name, label: name }),
    templateId: name.optional().describe('The topology template picked, if any.'),
    photo: photoSchema.nullable().describe('Null when the project came from a bike file.'),
    calibration: calibrationSchema,
    points: z.record(name, px).describe('Clicked point positions.'),
    typed: z.record(name, mm).describe('Exact positions; these win over clicks and stay fixed.'),
    provenance: z.record(name, provenanceSchema),
    constraints: z.array(constraintSchema),
    topology: topologySchema.optional().describe('Absent until a topology is picked.'),
    outlines: z.array(pxOutlineSchema),
    geometry: traceGeometrySchema,
  })
  .superRefine((p, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message })
    const known = (point: string) => Object.hasOwn(p.points, point) || Object.hasOwn(p.typed, point)
    const checkPoint = (point: string, path: (string | number)[]) => {
      if (!known(point)) issue(path, `Point "${point}" is neither clicked nor typed`)
    }

    for (const point of Object.keys(p.provenance)) checkPoint(point, ['provenance', point])
    p.constraints.forEach((c, i) => {
      checkPoint(c.a, ['constraints', i, 'a'])
      checkPoint(c.b, ['constraints', i, 'b'])
      if (c.a === c.b) issue(['constraints', i], 'A constraint needs two different points')
    })

    // A body's points may be still to place; the bike file export needs them all.
    const bodyIds = new Set(p.topology?.bodies.map((b) => b.id))
    p.outlines.forEach((outline, i) => {
      if (!bodyIds.has(outline.body))
        issue(['outlines', i, 'body'], `Unknown body "${outline.body}"`)
    })
  })
  .meta({
    title: 'Bike tracing project',
    description: `A photo trace of one bike configuration. traceVersion ${TRACE_VERSION}; pixels y-down, mm y-up from the BB.`,
  })

export type TraceProject = z.infer<typeof traceProjectSchema>
export type Topology = z.infer<typeof topologySchema>
export type DistanceConstraint = z.infer<typeof constraintSchema>
export type PhotoMeta = z.infer<typeof photoSchema>

export type ParseTraceProjectResult =
  { ok: true; project: TraceProject } | { ok: false; errors: string[] }

/**
 * Validates an unknown value (e.g. an imported file) as a tracing project,
 * upgrading an older version first. Never throws.
 */
export function parseTraceProject(input: unknown): ParseTraceProjectResult {
  const result = traceProjectSchema.safeParse(upgrade(input))
  if (result.success) return { ok: true, project: result.data }
  return {
    ok: false,
    errors: result.error.issues.map(
      (issue) => `${issue.path.length ? issue.path.join('.') : '(root)'}: ${issue.message}`,
    ),
  }
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Renames `from` keys to `to` keys, keeping the rest. */
const renamed = (record: Json, names: Record<string, string>): Json =>
  Object.fromEntries(Object.entries(record).map(([key, v]) => [names[key] ?? key, v]))

/**
 * Version 1 to 2: the calibration wheelbase becomes the published one (unless
 * one is published already), and the one tyre pair becomes the front tyre's.
 * Anything malformed is passed on as it is for validation to report.
 */
function upgrade(input: unknown): unknown {
  if (!isObject(input) || input.traceVersion !== 1) return input
  const { calibration, geometry } = input
  if (!isObject(calibration) || !isObject(calibration.landmarks)) return input
  if (!isObject(calibration.dimensions) || !isObject(geometry)) return input

  const { wheelbase, ...dimensions } = calibration.dimensions
  const published = geometry.published
  const upgradedGeometry =
    wheelbase !== undefined && (published === undefined || isObject(published))
      ? { ...geometry, published: { wheelbase, ...published } }
      : geometry
  return {
    ...input,
    traceVersion: 2,
    calibration: {
      ...calibration,
      landmarks: renamed(calibration.landmarks, {
        tyreTop: 'frontTyreTop',
        tyreBottom: 'frontTyreBottom',
      }),
      dimensions: renamed(dimensions, { wheelDiameter: 'frontTyreDiameter' }),
    },
    geometry: upgradedGeometry,
  }
}
