import { currentUser } from '../../../../../src/auth/index.ts'
import { businessFor, NotAllowed, adoptionOf } from '../../../../../src/businesses/index.ts'
import { db } from '../../../../../src/db/index.ts'
import { failStale } from '../../../../../src/execution/index.ts'
import { gridOf } from '../../../../../src/results/index.ts'

/** The business's grid as JSON, for the page to poll while a check run fills it. */
export async function GET(request: Request, { params }: { params: Promise<{ business: string }> }) {
  const user = await currentUser(request.headers)
  if (!user) return new Response('sign in', { status: 401 })
  const database = await db()
  try {
    const owned = await businessFor(database, user.id, (await params).business)
    await failStale(database, owned.id)
    return Response.json(await gridOf(database, owned, (await adoptionOf(database, owned.id)).grid), { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    if (error instanceof NotAllowed) return new Response('not found', { status: 404 })
    throw error
  }
}
