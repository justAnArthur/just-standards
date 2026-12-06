import { db } from '../../../../../src/db/index.ts'
import { appUrl, env } from '../../../../../src/env/index.ts'
import { PairingError, startPairing } from '../../../../../src/machines/index.ts'

export const dynamic = 'force-dynamic'

/** The runner's `connect`: a device code for it, a user code for the person to approve at the verification URI. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
  try {
    const started = await startPairing(await db(), { name: body.name, platform: body.platform })
    const verificationUri = `${appUrl(env())}/machines/pair`
    return Response.json({ ...started, verificationUri, verificationUriComplete: `${verificationUri}?code=${started.userCode}` })
  } catch (error) {
    if (error instanceof PairingError) return Response.json({ error: error.message }, { status: 400 })
    throw error
  }
}
