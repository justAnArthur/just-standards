import { start } from 'workflow/api'
import { db } from '../../../src/db/index.ts'
import { env } from '../../../src/env/index.ts'
import { executorKind } from '../../../src/execution/index.ts'
import { failScan, ScanRefused, scanWorkflow, settleAi, startScan } from '../../../src/scans/index.ts'
import { cappedJson, json, refused } from '../http.ts'

export const dynamic = 'force-dynamic'

/** Starts an anonymous scan of `{ "url": "…" }`: 202 with its link's id, or a refusal (src/scans/README.md). */
export async function POST(request: Request) {
  const body = await cappedJson(request, 8 * 1024)
  if (!body) return json({ error: 'the request is too large' }, 413)
  const e = env()
  try {
    const database = await db().catch(error => {
      console.error(`anonymous scan refused: the database could not be opened: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`)
      throw new ScanRefused(503, "scans can't start right now: try again in a few minutes")
    })
    const scan = await startScan(database, { url: body.url, headers: request.headers }, e)
    try {
      await start(scanWorkflow, [scan.id, executorKind(e)])
    } catch (error) {
      // a scan whose workflow never started is failed, and its AI reservation given back
      console.error(`anonymous scan ${scan.id.slice(0, 12)}: its workflow did not start: ${error instanceof Error ? error.message.slice(0, 200) : 'unknown'}`)
      await failScan(database, scan.id, "the scan couldn't start", 'lost')
      await settleAi(database, scan.id)
      throw new ScanRefused(503, "scans can't start right now: try again in a few minutes")
    }
    // the token goes in the body only: the page keeps it in its URL's fragment, the API reads it from a header
    return json({ id: scan.token, state: 'queued', status: '/api/scans/status', result: '/api/scans/result' }, 202)
  } catch (error) {
    if (error instanceof ScanRefused) return refused(error)
    throw error
  }
}
