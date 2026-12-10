import { db } from '../../../../../../src/db/index.ts'
import { env } from '../../../../../../src/env/index.ts'
import { claimCheckRun, readToken } from '../../../../../../src/execution/index.ts'
import { github } from '../../../../../../src/github/index.ts'
import { machineByToken } from '../../../../../../src/machines/index.ts'

export const dynamic = 'force-dynamic'

/**
 * A runner that runs checks asks for one: the oldest check run queued for its machine, now running, with the tokens
 * and keys a sandbox would get (204 when none waits). Apart from fix jobs, so a runner that doesn't run checks never
 * gets one.
 */
export async function POST(request: Request) {
  const database = await db()
  const machine = await machineByToken(database, request.headers.get('authorization'))
  if (!machine) return Response.json({ error: 'this machine isn’t connected: run `just-standards-runner connect` again' }, { status: 401 })
  const e = env()
  const job = await claimCheckRun(database, machine, {
    token: readToken(github()),
    ...(e.GH_PACKAGES_TOKEN ? { packagesPat: e.GH_PACKAGES_TOKEN } : {}),
    ...(e.PSI_KEY ? { psiKey: e.PSI_KEY } : {}),
  })
  return job ? Response.json({ job }, { headers: { 'cache-control': 'no-store' } }) : new Response(null, { status: 204 })
}
