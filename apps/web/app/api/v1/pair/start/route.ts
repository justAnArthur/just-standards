import { db } from '../../../../../src/db/index.ts'
import { appUrl, env } from '../../../../../src/env/index.ts'
import { PairingError, startPairing, TooManyCodes } from '../../../../../src/machines/index.ts'

export const dynamic = 'force-dynamic'

/** The runner's `connect`: a device code for it, a user code for the person to approve at the verification URI. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  try {
    // Vercel puts the caller's address first in x-forwarded-for.
    const address = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || undefined
    const started = await startPairing(await db(), { name: body.name, platform: body.platform, ...(address ? { address } : {}) })
    const verificationUri = `${appUrl(env())}/machines/pair`
    return Response.json({ ...started, verificationUri, verificationUriComplete: `${verificationUri}?code=${started.userCode}` })
  } catch (error) {
    if (error instanceof PairingError) return Response.json({ error: error.message }, { status: error instanceof TooManyCodes ? 429 : 400 })
    throw error
  }
}
