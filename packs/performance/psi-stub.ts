import { env } from 'just-standards/sdk'
// A local stand-in for PageSpeed Insights, for the psi items' tests: it answers each page URL with the JSON a test sets.
import { type Check, type Context, type LoadedItem, type Outcome, runCheck } from 'just-standards/sdk'
import { contextOf } from './fixture.ts'

export function psiStub(answers: Record<string, unknown>) {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const page = new URL(request.url).searchParams.get('url') ?? ''
      const answer = answers[page]
      return answer ? Response.json(answer) : Response.json({ error: { message: `no answer for ${page}` } }, { status: 500 })
    },
  })
  // the check reads the PSI endpoint through env(): a test points it here, and puts it back after
  const before = env().STANDARDS_PSI_URL
  const point = (url: string) => Object.assign(process.env, { STANDARDS_PSI_URL: url })
  point(`http://localhost:${server.port}/runPagespeed`)
  return {
    stop() {
      server.stop(true)
      point(before)
    },
  }
}

/** Runs the item in `dir` (its item.yml's psi check, with the schema's defaults) on `url`. */
export async function runPsiItem(dir: string, url: string): Promise<Outcome> {
  const { check } = Bun.YAML.parse(await Bun.file(`${dir}/item.yml`).text()) as { check: Check }
  const ctx: Context = {
    ...contextOf({ url }),
    item: { check: { path: '/', strategy: 'mobile', ...check }, key: 'performance/psi', dir } as unknown as LoadedItem,
  }
  return runCheck(ctx)
}
