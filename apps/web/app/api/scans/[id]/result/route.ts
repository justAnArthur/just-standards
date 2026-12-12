import { db } from '../../../../../src/db/index.ts'
import { scanOf } from '../../../../../src/scans/index.ts'
import { json, notFound } from '../../http.ts'

export const dynamic = 'force-dynamic'

/** A done scan's result, exactly the v1 contract (apps/site/sample-result.md); 202 while it runs, 422 when it failed. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const scan = await scanOf(await db(), (await params).id)
  if (!scan) return notFound()
  if (scan.result) return json(scan.result)
  if (scan.view.state === 'failed') return json({ state: 'failed', error: scan.view.error }, 422)
  return json({ state: scan.view.state }, 202, { 'retry-after': '2' })
}
