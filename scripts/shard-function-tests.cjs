// Print one shard of the Edge Function integration tests, one path per line,
// relative to supabase/functions. Usage: node scripts/shard-function-tests.cjs 2/4
//
// The files share test users and run global jobs (process-bids and friends), so
// they can't run in parallel against one database. CI gives each shard its own.
// File size stands in for duration: it needs no upkeep and new files are
// picked up automatically.
const fs = require('node:fs')
const path = require('node:path')

const functionsDir = path.join(__dirname, '../supabase/functions')

function shardFiles(files, count) {
  const shards = Array.from({ length: count }, () => ({ size: 0, names: [] }))
  const largestFirst = [...files].sort((a, b) => b.size - a.size || (a.name < b.name ? -1 : 1))
  for (const { name, size } of largestFirst) {
    const lightest = shards.reduce((min, shard) => (shard.size < min.size ? shard : min))
    lightest.size += size
    lightest.names.push(name)
  }
  return shards.map((shard) => shard.names.sort())
}

const [, index, count] = (process.argv[2] ?? '').match(/^(\d+)\/(\d+)$/)?.map(Number) ?? []
if (!(index >= 1 && index <= count)) {
  console.error('Usage: node scripts/shard-function-tests.cjs <index>/<count>')
  process.exit(1)
}

const files = fs.readdirSync(path.join(functionsDir, 'tests'))
  .filter((name) => name.endsWith('.test.ts'))
  .map((name) => ({ name: `tests/${name}`, size: fs.statSync(path.join(functionsDir, 'tests', name)).size }))
const names = shardFiles(files, count)[index - 1]
// An empty list would make `deno test` run every file it can find.
if (names.length === 0) {
  console.error(`Shard ${index}/${count} is empty: use fewer shards`)
  process.exit(1)
}
console.log(names.join('\n'))
