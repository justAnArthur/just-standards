import { db } from '../../../../src/db/index.ts'
import { env } from '../../../../src/env/index.ts'
import { cronRefusal } from '../../../../src/execution/index.ts'
import { expireScans } from '../../../../src/scans/index.ts'

export const dynamic = 'force-dynamic'

/** Vercel Cron, daily (apps/web/vercel.json): anonymous scans past their 30 days are deleted (src/scans). */
export async function GET(request: Request) {
  const refusal = cronRefusal(request.headers.get('authorization'), env().CRON_SECRET)
  if (refusal) return new Response(refusal === 503 ? 'the cron is not configured: set CRON_SECRET' : 'unauthorized', { status: refusal })
  return Response.json(await expireScans(await db()))
}
