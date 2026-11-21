/**
 * Validates the bike library and writes its index.
 *   node scripts/library.ts   # exits 1 on any error; warnings don't fail
 */
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildLibrary, INDEX_FILE } from '../src/library/buildLibrary.ts'

const LIBRARY_DIR = 'public/bikes'
const root = resolve(import.meta.dirname, '..', LIBRARY_DIR)
const { index, errors, warnings } = buildLibrary(root)

for (const { path, message } of warnings) console.warn(`warning: ${path}: ${message}`)
for (const { path, message } of errors) console.error(`error: ${path}: ${message}`)

if (errors.length > 0) {
  console.error(`Library build failed with ${errors.length} error(s).`)
  process.exit(1)
}

writeFileSync(join(root, INDEX_FILE), `${JSON.stringify(index, null, 2)}\n`)
const sizes = index.brands.flatMap((b) => b.models).flatMap((m) => m.sizes).length
console.log(
  `Wrote ${LIBRARY_DIR}/${INDEX_FILE}: ${sizes} size file(s), ${warnings.length} warning(s).`,
)
