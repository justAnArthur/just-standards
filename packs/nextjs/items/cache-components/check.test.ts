import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo({ 'package.json': '{"dependencies":{"next":"16.2.0"}}', 'next.config.ts': 'export default { cacheComponents: true }\n', ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))

test('a cached data function, called with the request values as arguments, passes', async () => {
  const outcome = await run({
    'src/lib/prices.ts': "export async function prices(locale: string) {\n  'use cache'\n  return fetch(`/prices/${locale}`)\n}\n",
    'src/app/page.tsx':
      "import { cookies } from 'next/headers'\nimport { prices } from '@/lib/prices'\nexport default async function Page() {\n  const locale = (await cookies()).get('locale')?.value ?? 'sk'\n  return <p>{await prices(locale)}</p>\n}\n",
  })
  expect(outcome).toEqual({ state: 'pass', evidence: expect.stringContaining("1 'use cache' scopes") })
})

test('junk: segment config exported through a list or re-exported from another file still fails', async () => {
  const outcome = await run({
    'app/page.tsx': "const dynamic = 'force-dynamic'\nexport { dynamic }\nexport default function Page() {}\n",
    'app/blog/page.tsx': "export { revalidate } from '../config'\nexport default function Page() {}\n",
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('app/page.tsx:2 (route segment config)')
  expect(outcome.evidence).toContain('app/blog/page.tsx:1 (route segment config)')
})

test("junk: cookies() moved into a helper, in the file or imported, still fails inside 'use cache'", async () => {
  const outcome = await run({
    'src/lib/session.ts': "import { cookies } from 'next/headers'\nexport async function locale() {\n  return (await cookies()).get('locale')?.value\n}\n",
    'src/lib/prices.ts':
      "import { locale as currentLocale } from './session'\nimport { headers } from 'next/headers'\nconst agent = async () => (await headers()).get('user-agent')\nexport async function prices() {\n  'use cache'\n  const lang = await currentLocale()\n  const ua = await agent()\n  return fetch(`/prices/${lang}/${ua}`)\n}\n",
  })
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain("src/lib/prices.ts:6 (currentLocale(), which reads cookies() or headers(), inside 'use cache')")
  expect(outcome.evidence).toContain("src/lib/prices.ts:7 (agent(), which reads cookies() or headers(), inside 'use cache')")
})

test('junk: turning cacheComponents off is not a pass', async () => {
  const dir = await gitRepo({
    'package.json': '{"dependencies":{"next":"16.2.0"}}',
    'next.config.ts': 'export default { cacheComponents: false }\n',
    'app/page.tsx': "export const dynamic = 'force-dynamic'\n",
  })
  dirs.push(dir)
  expect((await check(contextOf({ path: dir }))).state).toBe('na')
})
