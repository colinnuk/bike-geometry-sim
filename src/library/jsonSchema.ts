import { z } from 'zod'
import { traceProjectSchema } from '../tracing/traceSchema.ts'
import { bikeFileSchema } from './bikeSchema.ts'

/** Path of the committed schema, relative to the repo root. Served at SCHEMA_URL. */
export const JSON_SCHEMA_PATH = 'public/schema/bike.schema.json'

/** Path of the committed tracing-project schema. Served at TRACE_SCHEMA_URL. */
export const TRACE_JSON_SCHEMA_PATH = 'public/schema/trace.schema.json'

const emit = (schema: z.ZodType) =>
  `${JSON.stringify(z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' }), null, 2)}\n`

/** The published Draft 2020-12 JSON Schema, formatted exactly as committed. */
export function emitBikeJsonSchema(): string {
  return emit(bikeFileSchema)
}

/** The tracing project's JSON Schema, formatted exactly as committed. */
export function emitTraceJsonSchema(): string {
  return emit(traceProjectSchema)
}
