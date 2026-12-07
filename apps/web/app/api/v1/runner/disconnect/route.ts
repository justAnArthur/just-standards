import { db } from '../../../../../src/db/index.ts'
import { machineByToken, revokeMachine } from '../../../../../src/machines/index.ts'

export const dynamic = 'force-dynamic'

/** The runner's `disconnect`: its token stops working, and the machine leaves the person's list. */
export async function POST(request: Request) {
  const database = await db()
  const machine = await machineByToken(database, request.headers.get('authorization'))
  if (!machine) return Response.json({ error: 'this machine isn’t connected' }, { status: 401 })
  await revokeMachine(database, machine.userId, machine.id)
  return Response.json({ status: 'disconnected' })
}
