import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const manifest = { dependencies: { next: '16.0.0', payload: '3.94.0' } }
  const dir = await gitRepo({ 'package.json': JSON.stringify(manifest), ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

const types = (...slugs: string[]) => ({
  'src/payload-types.ts': `export interface Page { layout: (${slugs.map(slug => `{ blockType: '${slug}' }`).join(' | ')})[] }\n`,
})
const png = 'PNG'

test('blocks with their own picture pass: a literal per block, or a factory template per slug', async () => {
  const literal = await run({
    ...types('hero', 'cta'),
    'src/blocks/hero.ts': "export const Hero: Block = { slug: 'hero', imageURL: '/blocks/hero.png', fields: [] }\n",
    'src/blocks/cta.ts': "export const Cta: Block = { slug: 'cta', imageURL: '/blocks/cta.png', fields: [] }\n",
    'public/blocks/hero.png': png,
    'public/blocks/cta.png': png,
  })
  expect(literal).toEqual({ state: 'pass', evidence: 'all 2 blocks show a picture in the block picker' })
  const factory = await run({
    ...types('homeHero', 'faq'),
    'src/blocks/config.ts':
      "const block = (slug: string, fields: Field[]): Block => ({ slug, imageURL: `/blocks/${slug}.webp`, fields })\nexport const blocks = [block('homeHero', []), block('faq', [])]\n",
    'public/blocks/home-hero.webp': png,
    'public/blocks/faq.webp': png,
  })
  expect(factory.state).toBe('pass')
})

test('fails naming the blocks with no picture', async () => {
  const outcome = await run({
    ...types('hero', 'cta'),
    'src/blocks/hero.ts': "export const Hero: Block = { slug: 'hero', imageURL: '/blocks/hero.png', fields: [] }\n",
    'src/blocks/cta.ts': "export const Cta: Block = { slug: 'cta', fields: [] }\n",
    'public/blocks/hero.png': png,
  })
  expect(outcome).toEqual({ state: 'fail', evidence: '1 of 2 blocks have no picture in the block picker (imageURL): cta' })
})

test("junk: an imageURL to a file the site doesn't serve, an empty one, or one in a comment fails", async () => {
  const missingFile = await run({
    ...types('hero'),
    'src/blocks/hero.ts': "export const Hero: Block = { slug: 'hero', imageURL: '/blocks/hero.png', fields: [] }\n",
  })
  expect(missingFile.evidence).toContain('imageURL points at no file under public/: hero')
  expect((await run({ ...types('hero'), 'src/blocks/hero.ts': "export const Hero: Block = { slug: 'hero', imageURL: '', fields: [] }\n" })).state).toBe('fail')
  const commented = await run({
    ...types('hero'),
    'src/blocks/hero.ts': "export const Hero: Block = { slug: 'hero', /* imageURL: '/blocks/hero.png', */ fields: [] }\n",
    'public/blocks/hero.png': png,
  })
  expect(commented.state).toBe('fail')
})

test('junk: one placeholder picture for every block fails', async () => {
  const outcome = await run({
    ...types('hero', 'cta'),
    'src/blocks/hero.ts': "export const Hero: Block = { slug: 'hero', imageURL: '/blocks/block.png', fields: [] }\n",
    'src/blocks/cta.ts': "export const Cta: Block = { slug: 'cta', imageURL: '/blocks/block.png', fields: [] }\n",
    'public/blocks/block.png': png,
  })
  expect(outcome.evidence).toContain("blocks share one picture, so the picker can't tell them apart: hero, cta all show /blocks/block.png")
})

test("a toolkit's blocks are the toolkit's; blocks without committed types fail closed", async () => {
  expect(await run({ ...types('archive'), 'src/payload.config.ts': 'export default buildConfig({})\n' })).toEqual({
    state: 'pass',
    evidence: 'the 1 blocks come from a toolkit',
  })
  expect((await run({ 'src/collections/Pages.ts': "export const Pages = { fields: [{ name: 'layout', type: 'blocks', blocks: [] }] }\n" })).evidence).toContain(
    "payload-types.ts isn't committed",
  )
})
