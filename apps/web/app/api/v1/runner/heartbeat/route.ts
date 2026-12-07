import { ZodError } from 'zod'
import { db } from '../../../../../src/db/index.ts'
import { heartbeat, machineByToken } from '../../../../../src/machines/index.ts'

export const dynamic = 'force-dynamic'

/** A paired runner's heartbeat: what the machine has now, answered with its worker presets. */
export async function POST(request: Request) {
  const database = await db()
  const machine = await machineByToken(database, request.headers.get('authorization'))
  if (!machine) return Response.json({ error: 'this machine isn’t connected: run `just-standards-runner connect` again' }, { status: 401 })
  // A machine with thousands of checkouts sends a few hundred kilobytes; more isn't a heartbeat.
  if (Number(request.headers.get('content-length') ?? 0) > 512 * 1024) return Response.json({ error: 'the heartbeat is too large' }, { status: 413 })
  try {
    return Response.json(await heartbeat(database, machine, await request.json().catch(() => ({}))))
  } catch (error) {
    if (error instanceof ZodError) return Response.json({ error: `the heartbeat didn’t read: ${error.issues[0]?.message ?? 'bad body'}` }, { status: 400 })
    throw error
  }
}
