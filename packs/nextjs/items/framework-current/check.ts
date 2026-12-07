import { join } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { npmLatest } from 'just-standards/sdk/npm'
import { type Checkout, type NextApp, perApp, rangeOf } from 'just-standards/sdk/next'

const major = (version: string) => Number(version.match(/\d+/)?.[0])
/** A dist-tag rather than a version: what it installs is whatever the registry said on the day of the install. */
const TAG = /^(latest|canary|rc|beta|next|experimental|\*|x)$/

/** How each lockfile writes the resolved next version. */
const LOCKS: [file: string, pattern: RegExp][] = [
  ['bun.lock', /"next":\s*\[\s*"next@(\d+\.\d+\.\d+[\w.+-]*)"/],
  ['package-lock.json', /"node_modules\/next":\s*\{\s*"version":\s*"(\d+\.\d+\.\d+[\w.+-]*)"/],
  ['pnpm-lock.yaml', /(?:^|\s|\/)next@(\d+\.\d+\.\d+[\w.+-]*?)(?:\(|:|$)/m],
  ['yarn.lock', /^"?next@[^\n]*:\n\s+version:?\s+"?(\d+\.\d+\.\d+[\w.+-]*)/m],
]

/** The next version the app really runs: installed in a local checkout, else resolved in a lockfile beside it or at the root. */
async function resolved(app: NextApp, co: Checkout) {
  if (co.local) {
    const installed = Bun.file(join(co.where, app.root, 'node_modules/next/package.json'))
    if (await installed.exists()) {
      const { version } = (await installed.json()) as { version?: string }
      if (version) return { version, from: 'installed' }
    }
  }
  for (const dir of app.root ? [app.root, ''] : ['']) {
    for (const [file, pattern] of LOCKS) {
      const path = dir ? `${dir}/${file}` : file
      if (!co.files.includes(path)) continue
      const version = ((await co.read(path)) ?? '').match(pattern)?.[1]
      if (version) return { version, from: path }
    }
  }
  return undefined
}

export default async function frameworkCurrent(ctx: Context): Promise<Outcome> {
  let newest: string
  try {
    newest = await npmLatest('next')
  } catch (error) {
    return { state: 'error', evidence: `can't read the latest next from the npm registry: ${(error as Error).message}` }
  }
  return perApp(
    ctx,
    async (app, co) => {
      const range = await rangeOf(app, co)
      if (!range) return { fail: `${app.root ? `${app.root}/` : ''}package.json doesn't name a next version` }
      const found = await resolved(app, co)
      if (!found && TAG.test(range))
        return { fail: `next "${range}" is a dist-tag and no lockfile resolves it: pin a version, so a deploy builds what was tested` }
      const version = found?.version ?? range
      if (Number.isNaN(major(version))) return { fail: `can't read a version from next "${range}"` }
      const shown = found ? `next ${found.version} (${found.from}; package.json says ${range})` : `next ${range}`
      const behind = major(newest) - major(version)
      if (behind > 1) return { fail: `${shown} is ${behind} majors behind the latest ${newest}` }
      return { pass: `${shown}, latest ${newest}` }
    },
    { remote: true },
  )
}
