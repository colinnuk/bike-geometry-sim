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
import type { SpringSpec } from '../suspension/springs'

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

export const springSchema = z
  .discriminatedUnion('type', [
    z.strictObject({ type: z.literal('coil') }),
    z
      .strictObject({
        type: z.literal('air'),
        pistonDiameter: length.max(100),
        positiveLength: length.describe('Positive chamber length at top-out, before spacers.'),
        negativeLength: length.describe('Negative chamber length at top-out.'),
        spacerVolume: z.number().min(0).describe('Volume of one spacer, in cm³.'),
        spacers: z.int().min(0).describe('Spacers fitted.'),
        maxSpacers: z.int().min(0).describe('The most spacers the chamber takes.'),
        polytropicIndex: z.number().min(1).max(1.4).optional().describe('Defaults to 1.3.'),
        equalisationStroke: z
          .number()
          .min(0)
          .optional()
          .describe('Where the negative chamber equalises with the positive (mm). Defaults to 0.'),
      })
      .superRefine((spring, ctx) => {
        if (spring.spacers > spring.maxSpacers) {
          ctx.addIssue({
            code: 'custom',
            path: ['spacers'],
            message: `At most ${spring.maxSpacers} spacers fit`,
          })
        }
      }),
  ])
  .describe('A coil, or an air spring with approximate chamber sizes. Absent means coil.')

/**
 * Flags an air chamber that the full `travel` (mm) would squeeze to nothing
 * with every spacer fitted: `airTravelLimit` in springs.ts, repeated here
 * because the schema scripts run this file in plain Node, which can't
 * resolve its extensionless value imports.
 */
function checkAirChamber(
  spring: SpringSpec | undefined,
  travel: number | undefined,
  path: (string | number)[],
  ctx: z.RefinementCtx,
) {
  if (spring?.type !== 'air' || travel === undefined) return
  const area = Math.PI * (spring.pistonDiameter / 2) ** 2
  const left =
    area * (spring.positiveLength - travel) - spring.maxSpacers * spring.spacerVolume * 1000
  if (left <= 0) {
    ctx.addIssue({
      code: 'custom',
      path: [...path, 'positiveLength'],
      message: 'The positive chamber is too small for the travel with every spacer fitted',
    })
  }
}

/** The fork's fields, unchecked against each other, so a trace in progress can hold any of them. */
export const forkFields = z.strictObject({
  axleToCrown: length.describe('Measured from the bottom of the head tube plus lowerHeadsetStack.'),
  offset: z.number().min(0).max(150),
  lowerHeadsetStack: z.number().min(0).max(100).optional().describe('Defaults to 0.'),
  travel: length
    .max(300)
    .optional()
    .describe('Suspension travel; axleToCrown is at full extension. Absent for a rigid fork.'),
  spring: springSchema.optional().describe('Only with travel. Absent means coil.'),
})

export const forkSchema = forkFields.superRefine((fork, ctx) => {
  if (fork.spring && fork.travel === undefined) {
    ctx.addIssue({ code: 'custom', path: ['spring'], message: 'A fork spring needs fork travel' })
  }
  checkAirChamber(fork.spring, fork.travel, ['spring'], ctx)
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

/** Body id reserved for the front frame, which is fixed. */
export const FRAME_BODY = 'frame'

export const pointSchema = z.strictObject({ x: z.number(), y: z.number() })

const teeth = z.int().positive()

/** Solver points the frame body's outlines may anchor to as well as its own points. */
export const FRAME_LANDMARKS = ['bb', 'headTubeTop', 'headTubeBottom', 'seatTubeTop'] as const
export type FrameLandmark = (typeof FRAME_LANDMARKS)[number]

export const vertexSchema = z
  .strictObject({
    a: z.string().min(1),
    b: z.string().min(1),
    u: z.number(),
    v: z.number(),
  })
  .describe(
    'a + u·(b − a) + v·perp(b − a), where perp turns a vector 90° anticlockwise: the vertex in the frame where a→b is the unit x-axis.',
  )

const ring = z.array(vertexSchema).min(3, 'An outline needs at least 3 vertices')

export const outlineSchema = z.strictObject({
  body: z.string().min(1),
  path: ring.describe('The closed outline.'),
  holes: z.array(ring).optional().describe('Cut-outs, drawn as holes (even-odd fill).'),
})

export const chipSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  default: z.string().min(1).describe('Position id; the reference state uses it.'),
  positions: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        label: z.string().min(1),
        points: z
          .record(z.string().min(1), pointSchema)
          .describe(
            'Point overrides in reference coordinates. An override moves the point on every body that shares it.',
          ),
      }),
    )
    .min(2, 'A chip needs at least 2 positions'),
})

export const provenanceSchema = z
  .strictObject({
    source: z
      .enum(['photo', 'measured', 'typed', 'estimated'])
      .describe(
        'Traced from a photo, measured on a bike, typed from a published figure, or estimated.',
      ),
    uncertainty: z.number().min(0).describe('Roughly one standard deviation, in mm.'),
    note: z.string().optional(),
  })
  .describe('Where a point came from and how far to trust it.')

/**
 * The suspension block's fields, unrefined, so the tracing project can reuse
 * them as its topology without the points.
 */
export const suspensionFields = {
  points: z
    .record(z.string().min(1), pointSchema)
    .describe('Named points in the nominal frame, at full extension (top-out).'),
  bodies: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        points: z.array(z.string().min(1)).min(2, 'A body needs at least 2 points'),
      }),
    )
    .min(2)
    .describe(
      `Rigid bodies. "${FRAME_BODY}" is the fixed front frame; a point on 2+ bodies is a pivot joining them.`,
    ),
  shock: z.strictObject({
    bodyEye: z.string().min(1),
    shaftEye: z.string().min(1),
    eyeToEye: length,
    stroke: length,
    spring: springSchema.optional().describe('Absent means coil.'),
  }),
  rearAxle: z.string().min(1).describe('Point on exactly one body, which is not the frame.'),
  caliperBody: z.string().min(1).describe('Body the rear brake caliper is mounted on.'),
  idler: z
    .strictObject({
      point: z.string().min(1).describe('Idler centre; must be on `body`.'),
      body: z.string().min(1).describe('The frame or the link the idler is mounted on.'),
      teeth,
    })
    .optional()
    .describe('Chain idler on the tension run. Absent without one.'),
  jackshaft: z
    .strictObject({
      point: z.string().min(1).describe('Shaft centre; must be on `body`.'),
      body: z.string().min(1).describe('The frame or the link the shaft is mounted on.'),
      inputTeeth: teeth.describe('Sprocket the primary chain from the chainring drives.'),
      outputTeeth: teeth.describe('Sprocket that drives the main chain to the cog.'),
    })
    .optional()
    .describe(
      'Jackshaft: the chainring drives a primary chain to the input sprocket, and the output sprocket on the same shaft drives the main chain. Absent without one.',
    ),
  drivetrain: z.strictObject({
    chainring: teeth,
    cogs: z.array(teeth).min(1).describe('Teeth, ascending.'),
  }),
  chips: z
    .array(chipSchema)
    .optional()
    .describe(
      'Flip chips. The linkage is re-assembled at eyeToEye for every combination of positions.',
    ),
  outlines: z
    .array(outlineSchema)
    .optional()
    .describe(
      `Body silhouettes, each vertex anchored to two of its body's points (or, for "${FRAME_BODY}", frame landmarks).`,
    ),
  provenance: z
    .record(z.string().min(1), provenanceSchema)
    .optional()
    .describe('Per point: its source and uncertainty. Keys must be known points.'),
}

export const suspensionSchema = z
  .strictObject(suspensionFields)
  .superRefine((s, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message })
    const bodiesOf = (point: string) =>
      s.bodies.filter((b) => b.points.includes(point)).map((b) => b.id)
    const knownPoint = (point: string, path: (string | number)[]) => {
      const known = Object.hasOwn(s.points, point)
      if (!known) issue(path, `Unknown point "${point}"`)
      return known
    }

    const ids = new Set<string>()
    s.bodies.forEach((body, i) => {
      if (ids.has(body.id)) issue(['bodies', i, 'id'], `Duplicate body id "${body.id}"`)
      ids.add(body.id)
      body.points.forEach((point, j) => knownPoint(point, ['bodies', i, 'points', j]))
    })
    if (!ids.has(FRAME_BODY)) issue(['bodies'], `Needs a body with id "${FRAME_BODY}"`)

    for (const eye of ['bodyEye', 'shaftEye'] as const) {
      const point = s.shock[eye]
      if (knownPoint(point, ['shock', eye]) && bodiesOf(point).length === 0) {
        issue(['shock', eye], `Point "${point}" is not on any body`)
      }
    }

    if (knownPoint(s.rearAxle, ['rearAxle'])) {
      const bodies = bodiesOf(s.rearAxle)
      if (bodies.includes(FRAME_BODY)) {
        issue(['rearAxle'], 'The rear axle must not be on the frame')
      } else if (bodies.length !== 1) {
        issue(['rearAxle'], 'The rear axle must be on exactly one body')
      }
    }

    checkAirChamber(s.shock.spring, s.shock.stroke, ['shock', 'spring'], ctx)

    if (!ids.has(s.caliperBody)) issue(['caliperBody'], `Unknown body "${s.caliperBody}"`)

    for (const key of ['idler', 'jackshaft'] as const) {
      const mount = s[key]
      if (!mount) continue
      const { point, body } = mount
      const knownBody = ids.has(body)
      if (!knownBody) issue([key, 'body'], `Unknown body "${body}"`)
      if (knownPoint(point, [key, 'point']) && knownBody && !bodiesOf(point).includes(body)) {
        issue([key, 'point'], `Point "${point}" is not on body "${body}"`)
      }
    }

    if (s.drivetrain.cogs.some((cog, i, cogs) => i > 0 && cog <= cogs[i - 1]!)) {
      issue(['drivetrain', 'cogs'], 'Cogs must be in ascending order')
    }

    const chipIds = new Set<string>()
    s.chips?.forEach((chip, i) => {
      if (chipIds.has(chip.id)) issue(['chips', i, 'id'], `Duplicate chip id "${chip.id}"`)
      chipIds.add(chip.id)
      const positionIds = new Set<string>()
      chip.positions.forEach((position, j) => {
        if (positionIds.has(position.id)) {
          issue(['chips', i, 'positions', j, 'id'], `Duplicate position id "${position.id}"`)
        }
        positionIds.add(position.id)
        for (const point of Object.keys(position.points)) {
          knownPoint(point, ['chips', i, 'positions', j, 'points', point])
        }
      })
      if (!positionIds.has(chip.default)) {
        issue(['chips', i, 'default'], `No position with id "${chip.default}"`)
      }
    })

    for (const point of Object.keys(s.provenance ?? {})) {
      knownPoint(point, ['provenance', point])
    }

    s.outlines?.forEach((outline, i) => {
      const { body } = outline
      if (!ids.has(body)) {
        issue(['outlines', i, 'body'], `Unknown body "${body}"`)
        return
      }
      const onBody = new Set(s.bodies.find((b) => b.id === body)!.points)
      const isFrame = body === FRAME_BODY
      const checkRing = (ring: Vertex[], path: (string | number)[]) =>
        ring.forEach((vertex, j) => {
          if (vertex.a === vertex.b) {
            issue([...path, j], 'A vertex needs two different anchors')
          }
          for (const end of ['a', 'b'] as const) {
            const anchor = vertex[end]
            if (onBody.has(anchor)) continue
            if (isFrame && !(FRAME_LANDMARKS as readonly string[]).includes(anchor)) {
              issue(
                [...path, j, end],
                `"${anchor}" is not a point on "${FRAME_BODY}" or a frame landmark`,
              )
            } else if (!isFrame) {
              issue([...path, j, end], `Point "${anchor}" is not on body "${body}"`)
            }
          }
        })
      checkRing(outline.path, ['outlines', i, 'path'])
      outline.holes?.forEach((hole, h) => checkRing(hole, ['outlines', i, 'holes', h]))
    })
  })
  .describe(
    'Full-suspension linkage. Absent for a hardtail or rigid bike. See docs/library-format.md.',
  )

export const configurationSchema = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  frame: frameSchema,
  fork: forkSchema,
  wheels: z.strictObject({ front: wheelSchema, rear: wheelSchema }),
  published: publishedSchema.optional(),
  suspension: suspensionSchema.optional(),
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
export type Suspension = z.infer<typeof suspensionSchema>
export type Point = z.infer<typeof pointSchema>
export type Chip = z.infer<typeof chipSchema>
export type Vertex = z.infer<typeof vertexSchema>
export type Outline = z.infer<typeof outlineSchema>
export type Provenance = z.infer<typeof provenanceSchema>

// Compile-time checks: a configuration can be passed straight to `solve`,
// and the rim enum matches the solver's presets.
type Assert<T extends true> = T
type Equals<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
export type ConfigurationIsGeometry = Assert<BikeConfiguration extends Geometry ? true : false>
export type RimMatchesSolver = Assert<Equals<z.infer<typeof rimSchema>, Rim>>
export type SpringMatchesSprings = Assert<Equals<z.infer<typeof springSchema>, SpringSpec>>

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
