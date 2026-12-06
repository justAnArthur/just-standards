import { currentUser } from '../../../../../../src/auth/index.ts'
import { businessFor, NotAllowed } from '../../../../../../src/businesses/index.ts'
import { db } from '../../../../../../src/db/index.ts'
import { fixRunView } from '../../../../../../src/fixes/index.ts'

/** A fix run's state and its lines after `?after=`, for its pane to poll while it runs. */
export async function GET(request: Request, { params }: { params: Promise<{ business: string; run: string }> }) {
  const user = await currentUser(request.headers)
  if (!user) return new Response('sign in', { status: 401 })
  const { business, run } = await params
  const after = Number(new URL(request.url).searchParams.get('after') ?? -1)
  const database = await db()
  try {
    const owned = await businessFor(database, user.id, business)
    const view = await fixRunView(database, owned.id, run, Number.isInteger(after) ? after : -1)
    if (!view) return new Response('not found', { status: 404 })
    return Response.json({ ...view, mine: view.startedBy === user.id }, { headers: { 'cache-control': 'no-store' } })
  } catch (error) {
    if (error instanceof NotAllowed) return new Response('not found', { status: 404 })
    throw error
  }
}
