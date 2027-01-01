const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { Script } = require('node:vm')
const ts = require('typescript')

const source = readFileSync(resolve(__dirname, '../../apps/frontend/utils/movies.ts'), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
const exported = {}
new Script(compiled).runInNewContext({ exports: exported, encodeURIComponent })
const { rottenTomatoesLink } = exported

test('links to the Rotten Tomatoes page when it is known', () => {
  const link = rottenTomatoesLink('Jaws', 'https://www.rottentomatoes.com/m/jaws')
  assert.equal(link.label, 'View on Rotten Tomatoes')
  assert.equal(link.href, 'https://www.rottentomatoes.com/m/jaws')
})

test('otherwise searches for the title, and says so', () => {
  for (const unknown of [null, undefined]) {
    const link = rottenTomatoesLink('Tom + Jerry & Co?', unknown)
    assert.equal(link.label, 'Search Rotten Tomatoes')
    assert.equal(link.href, 'https://www.rottentomatoes.com/search?search=Tom%20%2B%20Jerry%20%26%20Co%3F')
  }
})
