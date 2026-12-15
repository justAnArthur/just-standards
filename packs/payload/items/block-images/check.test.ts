import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string | Uint8Array>) => {
  const manifest = { dependencies: { next: '16.0.0', payload: '3.94.0' } }
  const dir = await gitRepo({ 'package.json': JSON.stringify(manifest), ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

/** A PNG's signature and IHDR, `width` wide; `seed` makes each picture's bytes its own. */
function png(width: number, seed: number) {
  const bytes = new Uint8Array(64)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  new DataView(bytes.buffer).setUint32(16, width)
  new DataView(bytes.buffer).setUint32(20, 320)
  bytes[63] = seed
  return bytes
}

const types = (...slugs: string[]) => ({
  'src/payload-types.ts': `export interface Page { layout: (${slugs.map(slug => `{ blockType: '${slug}' }`).join(' | ')})[] }\n`,
})
const block = (name: string, slug: string, extra = '') => `export const ${name}: Block = { slug: '${slug}', ${extra}fields: [] }\n`

test('blocks with their own picture pass: a literal per block, an imported picture, or a factory template per slug', async () => {
  const literal = await run({
    ...types('hero', 'cta'),
    'src/blocks/hero.ts': block('Hero', 'hero', "imageURL: '/blocks/hero.png', "),
    'src/blocks/cta.ts': "import picture from './cta.png'\n" + block('Cta', 'cta', 'imageURL: picture.src, '),
    'public/blocks/hero.png': png(480, 1),
    'src/blocks/cta.png': png(480, 2),
  })
  expect(literal).toEqual({ state: 'pass', evidence: 'all 2 blocks show their own picture in the block picker' })
  const factory = await run({
    ...types('homeHero', 'faq'),
    'src/blocks/config.ts':
      "const block = (slug: string, fields: Field[]): Block => ({ slug, imageURL: `/blocks/${slug}.png`, fields })\nexport const blocks = [block('homeHero', []), block('faq', [])]\n",
    'public/blocks/home-hero.png': png(480, 1),
    'public/blocks/faq.png': png(480, 2),
  })
  expect(factory.state).toBe('pass')
})

test("a collection route made by a slug-first function, in a file that sorts first, isn't the block of the same slug", async () => {
  const route =
    'export function createCollectionRoute(\n  slug: "pages" | "projects",\n  prefix: "" | "/projects",\n) {\n  const base = createPageExports({ slug, prefix })\n  return base\n}\n'
  const withBlock = await run({
    ...types('projects'),
    'app/(frontend)/[locale]/projects/[slug]/page.tsx': 'export default createCollectionRoute("projects", "/projects").default\n',
    'lib/seo/collectionRoute.tsx': route,
    'components/blocks/projects/config.ts':
      'export const ProjectsBlock: Block = {\n  slug: "projects",\n  admin: { images: { thumbnail: { url: "/blocks/projects.png", alt: "Projects" } } },\n  fields: [],\n}\n',
    'public/blocks/projects.png': png(480, 1),
  })
  expect(withBlock).toEqual({ state: 'pass', evidence: 'all 1 blocks show their own picture in the block picker' })
  // the route alone makes no block of this repo's: the block is a toolkit's
  const toolkit = await run({
    ...types('projects'),
    'app/(frontend)/[locale]/projects/[slug]/page.tsx': 'export default createCollectionRoute("projects", "/projects").default\n',
    'lib/seo/collectionRoute.tsx': route,
  })
  expect(toolkit).toEqual({ state: 'pass', evidence: 'the 1 blocks come from a toolkit' })
})

test('junk: a factory with an object return type, or annotated `: Block` and delegating, still makes blocks that need a picture', async () => {
  const factories = {
    'object return type':
      "function block(slug: string, f: Field[]): { slug: string; admin: {} } { return { slug, fields: f } }\nexport const all = [block('faq', [])]\n",
    'object return type, arrow':
      "const block = (slug: string, f: Field[]): { slug: string } & { admin: {} } => ({ slug, fields: f })\nexport const all = [block('faq', [])]\n",
    'nested in a generic':
      "function block(slug: string, f: Field[]): Readonly<{ slug: string }> { return { slug, fields: f } }\nexport const all = [block('faq', [])]\n",
    'delegating arrow': "const block = (slug: string, f: Field[]): Block => makeBlock(slug, f)\nexport const all = [block('faq', [])]\n",
    'delegating function': "function block(slug: string, f: Field[]): Block { return makeBlock(slug, f) }\nexport const all = [block('faq', [])]\n",
  }
  for (const [name, text] of Object.entries(factories)) {
    const outcome = await run({ ...types('faq'), 'src/blocks/config.ts': text })
    expect({ name, state: outcome.state, evidence: outcome.evidence }).toEqual({
      name,
      state: 'fail',
      evidence: '1 of 1 blocks have no picture in the block picker (admin.images.thumbnail, or imageURL): faq',
    })
  }
})

const COLLECTIONS = {
  typed: "export const Projects: CollectionConfig<'projects'> = { slug: 'projects', fields: [] }\n",
  satisfies: "export const Projects = { slug: 'projects', fields: [] } satisfies CollectionConfig\n",
  wrapped: "export const Projects = defineCollection({ slug: 'projects', fields: [] })\n",
  listed: "export default buildConfig({ collections: [{ slug: 'users', fields: [] }, { slug: 'projects', fields: [] }] })\n",
  'by its keys': "export const Projects = { slug: 'projects', admin: { useAsTitle: 'title' }, fields: [] }\n",
  'made by a factory':
    "const collection = (slug: string, fields: Field[]): CollectionConfig => ({ slug, fields })\nexport const Projects = collection('projects', [])\n",
}
const BLOCKS = {
  typed: (picture: string) => block('ProjectsBlock', 'projects', picture),
  untyped: (picture: string) => `export const ProjectsBlock = { slug: 'projects', ${picture}fields: [] }\n`,
  listed: (picture: string) => `export const blocks: Block[] = [{ slug: 'projects', ${picture}fields: [] }]\n`,
}

test("a collection of a block's slug, in a file that sorts first, is never the block", async () => {
  for (const [collection, text] of Object.entries(COLLECTIONS)) {
    for (const [kind, config] of Object.entries(BLOCKS)) {
      const files = (picture: string) => ({
        ...types('projects'),
        'collections/Projects.ts': text,
        'components/blocks/projects/config.ts': config(picture),
        'public/blocks/projects.png': png(480, 1),
      })
      const shown = await run(files("imageURL: '/blocks/projects.png', "))
      expect({ collection, kind, state: shown.state }).toEqual({ collection, kind, state: 'pass' })
      // the collection doesn't hide a block that has no picture either
      const bare = await run(files(''))
      expect({ collection, kind, state: bare.state }).toEqual({ collection, kind, state: 'fail' })
    }
    const toolkit = await run({ ...types('projects'), 'collections/Projects.ts': text })
    expect({ collection, ...toolkit }).toEqual({ collection, state: 'pass', evidence: 'the 1 blocks come from a toolkit' })
  }
  // nothing says which of the two is the collection: the one with a picture is the block
  const unsaid = { ...types('projects'), 'collections/Projects.ts': BLOCKS.untyped(''), 'public/blocks/projects.png': png(480, 1) }
  expect((await run({ ...unsaid, 'components/projects.ts': BLOCKS.untyped("imageURL: '/blocks/projects.png', ") })).state).toBe('pass')
  expect((await run({ ...unsaid, 'components/projects.ts': BLOCKS.untyped('') })).state).toBe('fail')
})

test('junk: of two Block configs of one slug, the one with no picture fails', async () => {
  const outcome = await run({
    ...types('cta'),
    'src/blocks/a.ts': block('Cta', 'cta', "imageURL: '/blocks/cta.png', "),
    'src/blocks/b.ts': block('SmallCta', 'cta'),
    'public/blocks/cta.png': png(480, 1),
  })
  expect(outcome.state).toBe('fail')
})

test('fails naming the blocks with no picture', async () => {
  const outcome = await run({
    ...types('hero', 'cta'),
    'src/blocks/hero.ts': block('Hero', 'hero', "imageURL: '/blocks/hero.png', "),
    'src/blocks/cta.ts': block('Cta', 'cta'),
    'public/blocks/hero.png': png(480, 1),
  })
  expect(outcome).toEqual({ state: 'fail', evidence: '1 of 2 blocks have no picture in the block picker (admin.images.thumbnail, or imageURL): cta' })
})

test('junk: a missing file, an empty or remote imageURL, a text file named .png, or a pixel fails', async () => {
  const evidence = async (extra: string, files: Record<string, string | Uint8Array> = {}) =>
    (await run({ ...types('hero'), 'src/blocks/hero.ts': block('Hero', 'hero', extra), ...files })).evidence
  expect(await evidence("imageURL: '/blocks/hero.png', ")).toContain('hero (public/blocks/hero.png: no such file)')
  expect(await evidence("imageURL: '', ")).toContain('imageURL is empty')
  expect(await evidence("imageURL: 'https://placehold.co/480x320?text=hero', ")).toContain('is not a file the site serves')
  expect(await evidence("imageURL: '/blocks/hero.png', ", { 'public/blocks/hero.png': 'PNG' })).toContain('not a picture (text)')
  expect(await evidence("imageURL: '/blocks/hero.png', ", { 'public/blocks/hero.png': png(1, 1) })).toContain('1px wide, an icon rather than the block')
})

test('junk: a picture in a comment fails', async () => {
  const outcome = await run({
    ...types('hero'),
    'src/blocks/hero.ts': block('Hero', 'hero', "/* imageURL: '/blocks/hero.png', */ "),
    'public/blocks/hero.png': png(480, 1),
  })
  expect(outcome.state).toBe('fail')
})

test('junk: one placeholder for every block fails, under any names, however it is pointed at', async () => {
  const outcome = await run({
    ...types('hero', 'cta', 'faq'),
    'src/blocks/hero.ts': block('Hero', 'hero', "imageURL: '/blocks/hero.png', "),
    'src/blocks/cta.ts': block('Cta', 'cta', "imageURL: '/blocks/cta.png', "),
    'src/blocks/faq.ts': "import placeholder from './hero.png'\n" + block('Faq', 'faq', 'imageURL: placeholder.src, '),
    'public/blocks/hero.png': png(480, 7),
    'public/blocks/cta.png': png(480, 7),
    'src/blocks/hero.png': png(480, 7),
  })
  expect(outcome.evidence).toContain("blocks show the same picture, so the picker can't tell them apart: hero, cta, faq")
})

test("a toolkit's blocks are the toolkit's, though a field type, a seed or a renderer names them", async () => {
  const outcome = await run({
    ...types('richText', 'archive'),
    'src/collections/Pages.ts': "export const Pages = { slug: 'pages', fields: [{ name: 'body', type: 'richText' }] }\n",
    'src/seed/home.ts': "export const home = { layout: [{ blockType: 'richText' }, { blockType: 'archive' }] }\n",
    'src/components/RenderBlocks.tsx': "export const render = (b: { blockType: string }) => { switch (b.blockType) { case 'archive': return null } }\n",
  })
  expect(outcome).toEqual({ state: 'pass', evidence: 'the 2 blocks come from a toolkit' })
})

test('blocks without committed types fail closed', async () => {
  expect((await run({ 'src/collections/Pages.ts': "export const Pages = { fields: [{ name: 'layout', type: 'blocks', blocks: [] }] }\n" })).evidence).toContain(
    "payload-types.ts isn't committed",
  )
})

test("junk: a tiny SVG, or a nested block's picture, isn't this block's picture", async () => {
  const svg = await run({
    ...types('hero'),
    'src/blocks/hero.ts': block('Hero', 'hero', "imageURL: '/blocks/hero.svg', "),
    'public/blocks/hero.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  })
  expect(svg.evidence).toContain('an SVG with no width or viewBox')
  const small = await run({
    ...types('hero'),
    'src/blocks/hero.ts': block('Hero', 'hero', "imageURL: '/blocks/hero.svg', "),
    'public/blocks/hero.svg': '<svg viewBox="0 0 24 24"></svg>',
  })
  expect(small.evidence).toContain('24px wide')
  const nested = await run({
    ...types('section'),
    'src/blocks/section.ts':
      "export const Section: Block = { slug: 'section', fields: [{ name: 'inner', type: 'blocks', blocks: [{ slug: 'x', imageURL: '/blocks/x.png', fields: [] }] }] }\n",
    'public/blocks/x.png': png(480, 3),
  })
  expect(nested.evidence).toContain('no picture in the block picker (admin.images.thumbnail, or imageURL): section')
})

test("Payload 3's admin.images.thumbnail: a URL, { url, alt }, or a picture a shared helper builds", async () => {
  const literal = await run({
    ...types('hero', 'cta'),
    'src/blocks/hero.ts': block('Hero', 'hero', "admin: { images: { thumbnail: '/blocks/hero.png' } }, "),
    'src/blocks/cta.ts': block('Cta', 'cta', "admin: { group: 'x', images: { thumbnail: { url: '/blocks/cta.png', alt: 'CTA' } } }, "),
    'public/blocks/hero.png': png(480, 1),
    'public/blocks/cta.png': png(480, 2),
  })
  expect(literal).toEqual({ state: 'pass', evidence: 'all 2 blocks show their own picture in the block picker' })
  const helper = await run({
    ...types('hero', 'cta'),
    'src/blocks/admin.ts':
      'export function blockAdmin(opts: { label: string; picture: string }): Block["admin"] {\n  return { images: { thumbnail: { url: dataUri(opts.picture), alt: opts.label } } }\n}\n',
    'src/blocks/hero.ts': block('Hero', 'hero', "admin: blockAdmin({ label: 'Hero', picture: HERO.picture }), "),
    'src/blocks/cta.ts': block('Cta', 'cta', "admin: blockAdmin({ label: 'CTA', picture: CTA.picture }), "),
  })
  expect(helper).toEqual({
    state: 'pass',
    evidence: "all 2 blocks show their own picture in the block picker; 2 of them made in code (a data URI), so their size wasn't measured",
  })
})

test('junk: a helper that sets no thumbnail, a missing thumbnail file, or one built picture for two blocks fails', async () => {
  const noThumb = await run({
    ...types('hero'),
    'src/blocks/admin.ts': "export function blockAdmin(opts: { label: string }) {\n  return { group: 'x', description: opts.label }\n}\n",
    'src/blocks/hero.ts': block('Hero', 'hero', "admin: blockAdmin({ label: 'Hero' }), "),
  })
  expect(noThumb.state).toBe('fail')
  const missing = await run({ ...types('hero'), 'src/blocks/hero.ts': block('Hero', 'hero', "admin: { images: { thumbnail: '/blocks/hero.png' } }, ") })
  expect(missing.state).toBe('fail')
  const shared = await run({
    ...types('hero', 'cta'),
    'src/blocks/admin.ts': 'export function blockAdmin(opts: { picture: string }) {\n  return { images: { thumbnail: dataUri(opts.picture) } }\n}\n',
    'src/blocks/hero.ts': block('Hero', 'hero', 'admin: blockAdmin({ picture: SAME }), '),
    'src/blocks/cta.ts': block('Cta', 'cta', 'admin: blockAdmin({ picture: SAME }), '),
  })
  expect(shared).toMatchObject({ state: 'fail', evidence: expect.stringContaining("can't tell them apart: hero, cta") })
})
