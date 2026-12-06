import { applyWebhook } from '../../../../src/businesses/index.ts'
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
  if (delivery) await applyWebhook(await db(), github(), delivery)
  return new Response(null, { status: 204 })
}
