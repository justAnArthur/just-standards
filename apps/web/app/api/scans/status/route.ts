import { db } from '../../../../src/db/index.ts'
import { scanOf } from '../../../../src/scans/index.ts'
import { json } from '../../http.ts'
import { notFound, tokenOf } from '../http.ts'

export const dynamic = 'force-dynamic'

/**
 * Where a scan is: queued, running (with each result so far), done or failed. Its link's token comes in
 * `Authorization: Bearer <token>`, never the path. Poll it until done or failed.
 */
export async function GET(request: Request) {
  const token = tokenOf(request)
  const scan = token ? await scanOf(await db(), token) : undefined
  return scan ? json(scan.view) : notFound()
}
