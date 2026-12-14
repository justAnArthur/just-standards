import { afterAll, expect, test } from 'bun:test'
import { rm } from 'node:fs/promises'
import { contextOf, gitRepo } from 'just-standards/sdk/testing/next'
import check from './check.ts'

const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const run = async (files: Record<string, string>) => {
  const dir = await gitRepo({ 'package.json': JSON.stringify({ dependencies: { next: '16.2.0' } }), ...files })
  dirs.push(dir)
  return check(contextOf({ path: dir }))
}
const layout = { 'app/layout.tsx': 'export default function RootLayout({ children }) { return <html lang="en"><body>{children}</body></html> }\n' }
const globalError = `'use client'

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <h1>Something went wrong</h1>
        <button onClick={() => reset()}>Try again</button>
      </body>
    </html>
  )
}
`

test('app/global-error.tsx, a Client Component with its own html and body, passes; src/app too', async () => {
  expect(await run({ ...layout, 'app/global-error.tsx': globalError })).toMatchObject({ state: 'pass' })
  expect(await run({ 'src/app/(site)/layout.tsx': layout['app/layout.tsx'], 'src/app/global-error.tsx': globalError })).toMatchObject({ state: 'pass' })
})

test('an App Router app without global-error fails', async () => {
  expect(await run(layout)).toMatchObject({ state: 'fail', evidence: expect.stringContaining('no app/global-error.tsx') })
})

test('junk: an empty global-error, one that returns null, or a server component fails', async () => {
  expect(await run({ ...layout, 'app/global-error.tsx': '' })).toMatchObject({ state: 'fail' })
  expect(await run({ ...layout, 'app/global-error.tsx': "'use client'\nexport default function GlobalError() { return null }\n" })).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('renders no <html> and <body>'),
  })
  expect(await run({ ...layout, 'app/global-error.tsx': globalError.replace("'use client'", '') })).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining("isn't a Client Component"),
  })
})

test('a Pages Router app is na', async () => {
  expect(await run({ 'pages/index.tsx': 'export default function Home() { return <main /> }\n' })).toMatchObject({ state: 'na' })
})
