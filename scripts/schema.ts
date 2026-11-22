/**
 * Writes (`emit`) or verifies (`check`) the published JSON Schemas: the bike
 * file and the tracing project.
 *   node scripts/schema.ts emit
 *   node scripts/schema.ts check   # exits 1 if a committed file is stale
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import {
  emitBikeJsonSchema,
  emitTraceJsonSchema,
  JSON_SCHEMA_PATH,
  TRACE_JSON_SCHEMA_PATH,
} from '../src/library/jsonSchema.ts'

const mode = process.argv[2]
const schemas = [
  { path: JSON_SCHEMA_PATH, fresh: emitBikeJsonSchema() },
  { path: TRACE_JSON_SCHEMA_PATH, fresh: emitTraceJsonSchema() },
]

if (mode === 'emit') {
  for (const { path, fresh } of schemas) {
    const target = resolve(import.meta.dirname, '..', path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, fresh)
    console.log(`Wrote ${path}`)
  }
} else if (mode === 'check') {
  let stale = false
  for (const { path, fresh } of schemas) {
    let committed: string | null = null
    try {
      committed = readFileSync(resolve(import.meta.dirname, '..', path), 'utf8')
    } catch {
      // Missing file is reported as stale below.
    }
    if (committed !== fresh) {
      console.error(`${path} is stale. Run \`pnpm schema:emit\` and commit the result.`)
      stale = true
    } else {
      console.log(`${path} is up to date.`)
    }
  }
  if (stale) process.exit(1)
} else {
  console.error('Usage: node scripts/schema.ts <emit|check>')
  process.exit(2)
}
