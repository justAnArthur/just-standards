import { z } from 'zod'
import { db } from '../../../../../../../src/db/index.ts'
import { CheckRunRefused, finishMachineRun } from '../../../../../../../src/execution/index.ts'
import { machineByToken } from '../../../../../../../src/machines/index.ts'

export const dynamic = 'force-dynamic'

const Outcome = z.object({
  asset: z.string().max(200),
  exitCode: z.number().int(),
  error: z.string().max(2000).optional(),
  stderr: z.string().max(20_000).default(''),
})
const Finish = z.object({ outcomes: z.array(Outcome).max(200) })

/** A runner's last word on a check run: what each asset's checks came to. The run ends as a sandbox run does. */
export async function POST(request: Request, { params }: { params: Promise<{ run: string }> }) {
  const database = await db()
  const machine = await machineByToken(database, request.headers.get('authorization'))
  if (!machine) return Response.json({ error: 'this machine isn’t connected: run `just-standards-runner connect` again' }, { status: 401 })
  const parsed = Finish.safeParse(await request.json().catch(() => undefined))
  if (!parsed.success) return Response.json({ error: `the finish didn’t read: ${parsed.error.issues[0]?.message ?? 'bad body'}` }, { status: 400 })
  try {
    await finishMachineRun(database, machine, (await params).run, parsed.data.outcomes)
    return Response.json({ ok: true })
  } catch (error) {
    if (error instanceof CheckRunRefused) return Response.json({ error: error.message }, { status: 404 })
    throw error
  }
}
