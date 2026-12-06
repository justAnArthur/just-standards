import type { Context, Outcome } from 'just-standards/sdk'
import { npmLatest } from 'just-standards/sdk/npm'
import { perApp, rangeOf } from 'just-standards/sdk/next'

const major = (range: string) => Number(range.match(/\d+/)?.[0])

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
      if (/^(latest|canary|rc|beta)$/.test(range)) return { pass: `next@${range}, latest ${newest}` }
      if (Number.isNaN(major(range))) return { fail: `can't read a version from next "${range}"` }
      const behind = major(newest) - major(range)
      if (behind > 1) return { fail: `next ${range} is ${behind} majors behind the latest ${newest}` }
      return { pass: `next ${range}, latest ${newest}` }
    },
    { remote: true },
  )
}
