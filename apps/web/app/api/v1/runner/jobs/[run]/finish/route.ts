import { z } from 'zod'
import { db } from '../../../../../../../src/db/index.ts'
import { finishRun, FixError } from '../../../../../../../src/fixes/index.ts'
import { machineByToken } from '../../../../../../../src/machines/index.ts'

export const dynamic = 'force-dynamic'

const Finish = z.object({ state: z.enum(['done', 'failed', 'stopped']), error: z.string().max(20_000).optional() })

/** A runner's last word on a run, when `standards fix` ended without saying how (it refused, or was killed). */
export async function POST(request: Request, { params }: { params: Promise<{ run: string }> }) {
  const database = await db()
  const machine = await machineByToken(database, request.headers.get('authorization'))
  if (!machine) return Response.json({ error: 'this machine isn’t connected: run `just-standards-runner connect` again' }, { status: 401 })
  const parsed = Finish.safeParse(await request.json().catch(() => undefined))
  if (!parsed.success) return Response.json({ error: 'the finish didn’t read' }, { status: 400 })
  try {
    await finishRun(database, machine, (await params).run, parsed.data.state, parsed.data.error)
    return Response.json({ ok: true })
  } catch (error) {
    if (error instanceof FixError) return Response.json({ error: error.message }, { status: 404 })
    throw error
  }
}
