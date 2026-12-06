import { applyWebhook, firstDelivery, forgetDelivery } from '../../../../src/businesses/index.ts'
import { db } from '../../../../src/db/index.ts'
import { env } from '../../../../src/env/index.ts'
import { github, parseEvent, verifySignature } from '../../../../src/github/index.ts'

/** GitHub's deliveries for the App: installations and repos, kept current. */
export async function POST(request: Request) {
  const secret = env().GITHUB_APP_WEBHOOK_SECRET
  if (!secret) return new Response('webhooks are not configured', { status: 503 })
  const body = await request.text()
  if (!verifySignature(secret, body, request.headers.get('x-hub-signature-256'))) return new Response('bad signature', { status: 401 })
  const delivery = parseEvent(request.headers.get('x-github-event'), body)
  if (!delivery) return new Response(null, { status: 204 })
  const database = await db()
  // A redelivery (or a replay of a captured one) is applied once.
  const id = request.headers.get('x-github-delivery')
  if (!id) return new Response('no delivery id', { status: 400 })
  if (!(await firstDelivery(database, id, delivery.event))) return new Response(null, { status: 204 })
  try {
    await applyWebhook(database, github(), delivery)
  } catch (error) {
    // Failed: forget it, so a redelivery from GitHub's settings applies it.
    await forgetDelivery(database, id)
    throw error
  }
  return new Response(null, { status: 204 })
}
