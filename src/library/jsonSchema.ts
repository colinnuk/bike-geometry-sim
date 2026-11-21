import { z } from 'zod'
import { bikeFileSchema } from './bikeSchema.ts'

/** Path of the committed schema, relative to the repo root. Served at SCHEMA_URL. */
export const JSON_SCHEMA_PATH = 'public/schema/bike.schema.json'

/** The published Draft 2020-12 JSON Schema, formatted exactly as committed. */
export function emitBikeJsonSchema(): string {
  const schema = z.toJSONSchema(bikeFileSchema, { target: 'draft-2020-12', io: 'input' })
  return `${JSON.stringify(schema, null, 2)}\n`
}
