import { db } from '../../../../../../src/db/index.ts'
import { claimJob } from '../../../../../../src/fixes/index.ts'
import { machineByToken } from '../../../../../../src/machines/index.ts'

export const dynamic = 'force-dynamic'

/** A runner asks for work: the oldest fix run queued for its machine, now running (204 when none waits). */
export async function POST(request: Request) {
  const database = await db()
  const machine = await machineByToken(database, request.headers.get('authorization'))
  if (!machine) return Response.json({ error: 'this machine isn’t connected: run `just-standards-runner connect` again' }, { status: 401 })
  const job = await claimJob(database, machine)
  return job ? Response.json({ job }) : new Response(null, { status: 204 })
}
