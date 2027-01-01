const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { Script } = require('node:vm')
const ts = require('typescript')

const frontend = path.join(__dirname, '../../apps/frontend')

function load(file) {
  const source = fs.readFileSync(path.join(frontend, file), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  const exported = {}
  const require = (id) => load(`${id.replace('@/', '')}.ts`)
  new Script(outputText).runInNewContext({ exports: exported, require })
  return exported
}

const { rules, sitemap: sitemapUrl } = load('app/robots.ts').default()
const isDisallowed = (pathname) => rules.disallow.some((prefix) => pathname.startsWith(prefix))

test('robots.txt disallows every signed-in section except invite links', () => {
  const sections = fs.readdirSync(path.join(frontend, 'app/(authenticated)'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
  const crawlable = sections.filter((name) => !isDisallowed(`/${name}`) && !isDisallowed(`/${name}/`))
  assert.deepEqual(crawlable, ['join'])
})

test('sitemap lists only crawlable pages on the canonical host', () => {
  assert.equal(sitemapUrl, 'https://www.fantasyreel.com/sitemap.xml')
  for (const { url } of load('app/sitemap.ts').default()) {
    const { origin, pathname } = new URL(url)
    assert.equal(origin, 'https://www.fantasyreel.com')
    assert.equal(isDisallowed(pathname), false, `${pathname} is disallowed`)
  }
})

test('session middleware leaves crawler files alone but still guards app pages', () => {
  const source = fs.readFileSync(path.join(frontend, 'middleware.ts'), 'utf8')
  const pattern = source.match(/^\s*'(\/\(\(\?!.*)',$/m)[1].replace(/\\\\/g, '\\')
  const guarded = (pathname) => new RegExp(`^${pattern}$`).test(pathname)
  for (const file of ['/robots.txt', '/sitemap.xml', '/opengraph-image.png']) assert.equal(guarded(file), false, file)
  for (const page of ['/', '/dashboard', '/league/1', '/robots.txt/x', '/sitemap.xmlx']) assert.equal(guarded(page), true, page)
})
