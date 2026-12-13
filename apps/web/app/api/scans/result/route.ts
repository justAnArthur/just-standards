import { db } from '../../../../src/db/index.ts'
import { scanOf } from '../../../../src/scans/index.ts'
import { json } from '../../http.ts'
import { notFound, tokenOf } from '../http.ts'

export const dynamic = 'force-dynamic'

/**
 * A done scan's result, exactly the v1 contract (just-standards/contract/sample-result.md); 202 while it runs, 422 when it failed.
 * Its link's token comes in `Authorization: Bearer <token>`, never the path.
 */
export async function GET(request: Request) {
  const token = tokenOf(request)
  const scan = token ? await scanOf(await db(), token) : undefined
  if (!scan) return notFound()
  if (scan.result) return json(scan.result)
  if (scan.view.state === 'failed') return json({ state: 'failed', error: scan.view.error }, 422)
  return json({ state: scan.view.state }, 202, { 'retry-after': '2' })
}
