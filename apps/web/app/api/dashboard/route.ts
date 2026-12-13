import { currentUser } from '../../../src/auth/index.ts'
import { businessesOf } from '../../../src/businesses/index.ts'
import { db } from '../../../src/db/index.ts'
import { dashboardFor } from '../../(app)/dashboard/data.ts'

/** Every business's grid as one, as JSON, for the table to poll while check runs fill it. */
export async function GET(request: Request) {
  const user = await currentUser(request.headers)
  if (!user) return new Response('sign in', { status: 401 })
  const database = await db()
  return Response.json(await dashboardFor(database, await businessesOf(database, user.id)), { headers: { 'cache-control': 'no-store' } })
}
