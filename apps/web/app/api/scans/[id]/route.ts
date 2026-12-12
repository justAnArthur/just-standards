import { db } from '../../../../src/db/index.ts'
import { scanOf } from '../../../../src/scans/index.ts'
import { json, notFound } from '../http.ts'

export const dynamic = 'force-dynamic'

/** Where a scan is: queued, running (with each result so far), done or failed. Poll it until done or failed. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const scan = await scanOf(await db(), (await params).id)
  return scan ? json(scan.view) : notFound()
}
