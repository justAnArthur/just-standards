import { z } from 'zod'
import { db } from '../../../../../../../src/db/index.ts'
import { FixError, REPORT_LINES, reportRun } from '../../../../../../../src/fixes/index.ts'
import { machineByToken } from '../../../../../../../src/machines/index.ts'

export const dynamic = 'force-dynamic'

/** What a Function takes in one request, with room to spare: the runner sends larger output in several reports. */
const BODY_MAX = 4 * 1024 * 1024

const Report = z.object({
  lines: z
    .array(z.object({ kind: z.enum(['claude', 'reviewer', 'review', 'run', 'check', 'runner', 'proposal']), line: z.string() }))
    .max(REPORT_LINES)
    .default([]),
  /** The run's line number of the first line: lines the app already has (a resend) are dropped. */
  from: z.number().int().nonnegative().optional(),
  /** The questions whose answers the runner applied: those aren't sent again. */
  acked: z.array(z.string().max(200)).max(500).optional(),
})

/** A runner's report on a run it claimed: new lines, answered with the app's answers and whether to stop. */
export async function POST(request: Request, { params }: { params: Promise<{ run: string }> }) {
  const database = await db()
  const machine = await machineByToken(database, request.headers.get('authorization'))
  if (!machine) return Response.json({ error: 'this machine isn’t connected: run `just-standards-runner connect` again' }, { status: 401 })
  if (Number(request.headers.get('content-length') ?? 0) > BODY_MAX)
    return Response.json({ error: 'the report is too large: send it in parts' }, { status: 413 })
  const text = await request.text()
  if (text.length > BODY_MAX) return Response.json({ error: 'the report is too large: send it in parts' }, { status: 413 })
  let body: unknown
  try {
    body = JSON.parse(text || '{}')
  } catch {
    return Response.json({ error: 'the report isn’t JSON' }, { status: 400 })
  }
  const parsed = Report.safeParse(body)
  if (!parsed.success) return Response.json({ error: `the report didn’t read: ${parsed.error.issues[0]?.message ?? 'bad body'}` }, { status: 400 })
  try {
    return Response.json(await reportRun(database, machine, (await params).run, parsed.data))
  } catch (error) {
    // 409: the run ended here (stopped, or found lost), so the runner stops it too.
    if (error instanceof FixError) return Response.json({ error: error.message }, { status: 409 })
    throw error
  }
}
