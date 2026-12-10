import { z } from 'zod'
import { db } from '../../../../../../../src/db/index.ts'
import { CHECK_REPORT_LINES, CheckReportOutOfStep, CheckRunRefused, reportCheckRun } from '../../../../../../../src/execution/index.ts'
import { machineByToken } from '../../../../../../../src/machines/index.ts'

export const dynamic = 'force-dynamic'

/** What a Function takes in one request, with room to spare: the runner sends more in several reports. */
const BODY_MAX = 4 * 1024 * 1024

const Report = z.object({
  /** The engine's NDJSON lines, in order. */
  lines: z.array(z.string()).max(CHECK_REPORT_LINES).default([]),
  /** The run's line number of the first line: the next the app expects, else 409 with where it is. */
  from: z.number().int().nonnegative(),
})

/** A runner's report on a check run it claimed: the engine's new lines, answered with whether to stop. */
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
    return Response.json(await reportCheckRun(database, machine, (await params).run, parsed.data))
  } catch (error) {
    if (error instanceof CheckRunRefused) return Response.json({ error: error.message }, { status: 404 })
    // 409: not where the app is; the runner sends again from `reported`.
    if (error instanceof CheckReportOutOfStep) return Response.json({ error: error.message, reported: error.reported }, { status: 409 })
    throw error
  }
}
