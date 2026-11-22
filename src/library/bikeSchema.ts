/**
 * Bike library file format: the single source of truth for one size file
 * (`public/bikes/<brand>/<model-year>/<size>.json`). The published JSON Schema
 * is emitted from this module; see docs/library-format.md.
 *
 * Only type imports from the app here, so Node can run the schema scripts
 * directly with type stripping.
 */
import { z } from 'zod'
import type { Geometry, Rim } from '../geometry/solve'

export const SCHEMA_VERSION = 1
export const SCHEMA_URL = '/schema/bike.schema.json'

const length = z.number().positive()
const angle = (min: number, max: number) => z.number().min(min).max(max)

export const rimSchema = z.enum(['29', '27.5', '26'])

export const categorySchema = z.enum([
  'xc',
  'trail',
  'enduro',
  'downhill',
  'road',
  'gravel',
  'other',
])

export const frameSchema = z.strictObject({
  stack: length,
  reach: length,
  headAngle: angle(45, 85).describe('Degrees from horizontal.'),
  seatAngle: angle(45, 90).describe('Degrees from horizontal.'),
  headTubeLength: length,
  seatTubeLength: length,
  chainstayLength: length,
  bbDrop: z
    .number()
    .min(-150)
    .max(150)
    .describe('BB below the rear axle centre, positive downwards.'),
})

export const forkSchema = z.strictObject({
  axleToCrown: length.describe('Measured from the bottom of the head tube plus lowerHeadsetStack.'),
  offset: z.number().min(0).max(150),
  lowerHeadsetStack: z.number().min(0).max(100).optional().describe('Defaults to 0.'),
  travel: length
    .max(300)
    .optional()
    .describe('Suspension travel; axleToCrown is at full extension. Absent for a rigid fork.'),
})

export const wheelSchema = z.strictObject({
  rim: rimSchema.describe('Rim preset; 700c uses "29" (same bead seat diameter).'),
  tyreWidth: length.max(150),
})

export const publishedSchema = z
  .strictObject({
    wheelbase: length.optional(),
    trail: z.number().optional(),
    bbHeight: length.optional(),
    effectiveTopTube: length.optional(),
    frontCentre: length.optional(),
  })
  .describe('Values the manufacturer quotes, cross-checked against the solver at build time.')

export const configurationSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  frame: frameSchema,
  fork: forkSchema,
  wheels: z.strictObject({ front: wheelSchema, rear: wheelSchema }),
  published: publishedSchema.optional(),
})

export const bikeFileSchema = z
  .strictObject({
    $schema: z.string().optional(),
    schemaVersion: z.literal(SCHEMA_VERSION),
    brand: z.string().min(1),
    model: z.string().min(1),
    year: z.int().min(1900).max(2100).nullable(),
    size: z.string().min(1),
    category: categorySchema,
    source: z.strictObject({
      url: z.url().nullable(),
      notes: z.string().nullable(),
    }),
    defaultConfiguration: z.string().min(1).describe('Must match a configuration id.'),
    configurations: z
      .array(configurationSchema)
      .min(1)
      .describe('Configuration ids must be unique.'),
  })
  .superRefine((bike, ctx) => {
    const seen = new Set<string>()
    bike.configurations.forEach((config, i) => {
      if (seen.has(config.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['configurations', i, 'id'],
          message: `Duplicate configuration id "${config.id}"`,
        })
      }
      seen.add(config.id)
    })
    if (!seen.has(bike.defaultConfiguration)) {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultConfiguration'],
        message: `No configuration with id "${bike.defaultConfiguration}"`,
      })
    }
  })
  .meta({
    title: 'Bike geometry library file',
    description: `One size of one bike model. schemaVersion ${SCHEMA_VERSION}; lengths in mm, angles in degrees.`,
  })

export type BikeFile = z.infer<typeof bikeFileSchema>
export type BikeConfiguration = z.infer<typeof configurationSchema>
export type Category = z.infer<typeof categorySchema>

// Compile-time checks: a configuration can be passed straight to `solve`,
// and the rim enum matches the solver's presets.
type Assert<T extends true> = T
type Equals<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
export type ConfigurationIsGeometry = Assert<BikeConfiguration extends Geometry ? true : false>
export type RimMatchesSolver = Assert<Equals<z.infer<typeof rimSchema>, Rim>>

export type ParseBikeFileResult = { ok: true; bike: BikeFile } | { ok: false; errors: string[] }

/** Validates an unknown value (e.g. fetched JSON) as a bike file. Never throws. */
export function parseBikeFile(input: unknown): ParseBikeFileResult {
  const result = bikeFileSchema.safeParse(input)
  if (result.success) return { ok: true, bike: result.data }
  return {
    ok: false,
    errors: result.error.issues.map(
      (issue) => `${issue.path.length ? issue.path.join('.') : '(root)'}: ${issue.message}`,
    ),
  }
}
