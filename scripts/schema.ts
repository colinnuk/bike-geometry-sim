/**
 * Writes (`emit`) or verifies (`check`) the published bike JSON Schema.
 *   node scripts/schema.ts emit
 *   node scripts/schema.ts check   # exits 1 if the committed file is stale
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { emitBikeJsonSchema, JSON_SCHEMA_PATH } from '../src/library/jsonSchema.ts'

const mode = process.argv[2]
const target = resolve(import.meta.dirname, '..', JSON_SCHEMA_PATH)
const fresh = emitBikeJsonSchema()

if (mode === 'emit') {
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, fresh)
  console.log(`Wrote ${JSON_SCHEMA_PATH}`)
} else if (mode === 'check') {
  let committed: string | null = null
  try {
    committed = readFileSync(target, 'utf8')
  } catch {
    // Missing file is reported as stale below.
  }
  if (committed !== fresh) {
    console.error(`${JSON_SCHEMA_PATH} is stale. Run \`pnpm schema:emit\` and commit the result.`)
    process.exit(1)
  }
  console.log(`${JSON_SCHEMA_PATH} is up to date.`)
} else {
  console.error('Usage: node scripts/schema.ts <emit|check>')
  process.exit(2)
}
