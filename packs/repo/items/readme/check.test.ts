import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/repo'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo(files)
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

const manifest = JSON.stringify({ scripts: { dev: 'next dev', build: 'next build', test: 'bun test' } })
const GOOD = `# Acme rentals

The website of Acme, a bike rental shop in Bratislava. Visitors pick a bike, see the price for the days they need and
book it; the shop's staff edit bikes, prices and opening hours in the CMS. Pages are rendered on the server with Next.js,
and the content comes from Payload, which stores it in Postgres and its uploads in object storage.

## Run it

Copy \`.env.example\` to \`.env\` and fill in the database URL, then:

\`\`\`sh
bun install
bun run dev
\`\`\`

## Deploy

Every push to main builds with \`bun run build\` and deploys to Vercel; pull requests get a preview. Tests run with
\`bun run test\` in CI before the build.
`

test('a README with sections, prose and the repo’s own commands passes', async () => {
  expect(await run({ 'package.json': manifest, 'README.md': GOOD })).toEqual({ state: 'pass', evidence: expect.stringContaining('README.md:') })
})

test('no README, a short one, or a template one fails', async () => {
  expect((await run({ 'package.json': manifest })).evidence).toContain('no README')
  expect((await run({ 'README.md': '# Acme\n\nA site.\n' })).evidence).toContain('under 400')
  expect((await run({ 'package.json': manifest, 'README.md': `${GOOD}\nThis project was bootstrapped with create-next-app.\n` })).evidence).toContain(
    'template text',
  )
})

test('junk: 400 x’s, a repeated paragraph, or lorem ipsum fail', async () => {
  expect((await run({ 'README.md': `# A\n\n## B\n\n${'x'.repeat(450)}\n` })).evidence).toContain('one character repeated')
  const paragraph = 'This repository contains the code for the project and everything it needs.\n'
  expect((await run({ 'README.md': `# A\n\n## B\n\n${paragraph.repeat(8)}` })).evidence).toContain('filler')
  expect((await run({ 'README.md': `# A\n\n## B\n\nLorem ipsum dolor sit amet, ${'consectetur adipiscing elit. '.repeat(20)}` })).state).toBe('fail')
})

test('junk: badges and code padding the length, or commands the repo doesn’t have, fail', async () => {
  const badges = `# A\n\n## B\n\n${'[![build](https://img.shields.io/badge/build-passing-green)](https://ci.example) '.repeat(10)}\n\`\`\`sh\n${'echo hi\n'.repeat(80)}\`\`\`\n`
  expect((await run({ 'README.md': badges })).evidence).toContain('under 400')
  const wrong = GOOD.replace('bun run dev', 'npm run start:prod').replace('bun run build', 'yarn deploy').replace('bun run test', 'pnpm verify')
  expect((await run({ 'package.json': manifest, 'README.md': wrong })).evidence).toContain("scripts package.json doesn't have: start:prod, deploy, verify")
})

test("a monorepo app folder without its own README is described by the repo's", async () => {
  const dir = await gitRepo({ 'README.md': GOOD, 'package.json': manifest, 'apps/www/package.json': manifest, 'apps/www/src/page.ts': 'x' })
  dirs.push(dir)
  const outcome = await check(contextOf({ path: `${dir}/apps/www` }))
  expect(outcome.state).toBe('pass')
  expect(outcome.evidence).toContain('../../README.md')
})

test('junk: an app folder with no README anywhere up to the repo root fails', async () => {
  const dir = await gitRepo({ 'package.json': manifest, 'apps/www/package.json': manifest })
  dirs.push(dir)
  expect((await check(contextOf({ path: `${dir}/apps/www` }))).state).toBe('fail')
})

test('a README under .github/ is still held to the root package.json', async () => {
  const outcome = await run({ '.github/README.md': GOOD.replace('bun run dev', 'bun run nope'), 'package.json': manifest })
  expect(outcome.evidence).toContain("scripts package.json doesn't have: nope")
})

test("junk: an untracked README above the app folder isn't the repo's", async () => {
  const dir = await gitRepo({ 'package.json': manifest, 'apps/www/package.json': manifest, '.gitignore': 'README.md\n' })
  dirs.push(dir)
  await Bun.write(`${dir}/README.md`, GOOD)
  expect((await check(contextOf({ path: `${dir}/apps/www` }))).state).toBe('fail')
})

test('precision corpus (2026-12-12): prose naming a package manager, a Docker self-host README, one command in three sections', async () => {
  const prose = GOOD.replace('## Run it', '## Stack\n\nNext.js, Payload and the pnpm package manager.\n\n## Run it')
  expect(await run({ 'package.json': manifest, 'README.md': prose })).toMatchObject({ state: 'pass' })
  const docker = GOOD.replace(
    /## Run it[\s\S]*$/,
    '## Run it\n\nOn your own server, with Docker installed, the compose file starts the site, its database and the image service together, and keeps their data in named volumes between upgrades:\n\n```sh\ndocker compose up -d\n```\n',
  )
  expect(await run({ 'package.json': manifest, 'docker-compose.yml': 'services: {}\n', 'README.md': docker })).toMatchObject({ state: 'pass' })
  // junk: a Docker command the repo has no Docker setup for doesn't count
  expect(await run({ 'package.json': manifest, 'README.md': docker })).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('names none of the scripts'),
  })
  const thrice = `${GOOD}\n## Migrations\n\n\`\`\`sh\npnpm --filter web supabase db push\n\`\`\`\n\n## Deploy\n\n\`\`\`sh\npnpm --filter web supabase db push\n\`\`\`\n\n## Reset\n\n\`\`\`sh\npnpm --filter web supabase db push\n\`\`\`\n`
  expect((await run({ 'package.json': manifest, 'README.md': thrice })).evidence).not.toContain('filler')
})
