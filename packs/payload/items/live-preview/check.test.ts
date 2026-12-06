import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>, deps: Record<string, string> = { '@payloadcms/live-preview-react': '3.94.0' }) => {
  const manifest = { dependencies: { next: '16.0.0', payload: '3.94.0', ...deps } }
  const dir = await gitRepo({ 'package.json': JSON.stringify(manifest), ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}

const config = {
  'src/payload.config.ts': "export default buildConfig({ admin: { livePreview: { url: ({ data }) => `/${data.slug}`, collections: ['pages'] } } })\n",
}
const refresh = {
  'src/components/LivePreviewListener.tsx':
    "'use client'\nimport { RefreshRouteOnSave } from '@payloadcms/live-preview-react'\nexport const LivePreviewListener = () => <RefreshRouteOnSave serverURL={process.env.NEXT_PUBLIC_SERVER_URL} refresh={() => {}} />\n",
}

test('passes livePreview with a url and a frontend that refreshes', async () => {
  expect(await run({ ...config, ...refresh })).toEqual({ state: 'pass', evidence: expect.stringContaining('the frontend refreshes') })
})

test('fails without livePreview', async () => {
  expect((await run({ 'src/payload.config.ts': 'admin: {}' })).state).toBe('fail')
})

test('junk: an empty livePreview, or one in a comment, fails', async () => {
  expect((await run({ 'src/payload.config.ts': 'admin: { livePreview: {} }', ...refresh })).evidence).toContain('no livePreview with a url')
  expect((await run({ 'src/payload.config.ts': '// admin: { livePreview: { url } }\nadmin: {}', ...refresh })).state).toBe('fail')
})

test('junk: livePreview set in the admin but nothing on the frontend refreshes', async () => {
  expect((await run(config)).evidence).toContain('no page renders RefreshRouteOnSave')
  expect((await run({ ...config, ...refresh }, {})).evidence).toContain('no @payloadcms/live-preview-react')
})
