// Pairing a machine, as a device-code flow (RFC 8628): the runner asks for a code, a signed-in person approves it in
// the app, and the runner's next poll gets the machine's token, once. Only hashes of the codes and the token are kept.
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { and, count, eq, lt } from 'drizzle-orm'
import { type Db, schema } from '../db/index.ts'

const { machine, pairing } = schema

/** How long a code waits for its approval. */
export const PAIRING_TTL_MS = 10 * 60_000
/** How often the runner may poll. */
export const POLL_INTERVAL_S = 5

/** Characters a person won't misread: no 0/O, 1/I/L. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** `ABCD-2345`: eight characters a person types, with a hyphen. */
export const userCode = () => {
  const chars = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)])
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`
}

/** What a person may type for a code: any case, with or without the hyphen or spaces. */
export const normalizeCode = (input: string) => {
  const chars = input.toUpperCase().replace(/[^A-Z0-9]/g, '')
  return chars.length === 8 ? `${chars.slice(0, 4)}-${chars.slice(4)}` : undefined
}

const PLATFORMS = ['darwin', 'linux', 'win32'] as const
export type Platform = (typeof PLATFORMS)[number]

export class PairingError extends Error {}

/** How many codes one address may ask for while they wait. */
export const CODES_PER_ADDRESS = 10

/** Too many codes asked for from one address: it waits until some expire. */
export class TooManyCodes extends PairingError {}

/** Starts a pairing: the device code is the runner's secret, the user code is for the person. */
export async function startPairing(db: Db, input: { name: unknown; platform: unknown; address?: string }, now = new Date()) {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (!name || name.length > 60) throw new PairingError('a machine name is 1 to 60 characters')
  if (!PLATFORMS.includes(input.platform as Platform)) throw new PairingError('the platform is darwin, linux or win32')
  // Old codes go: nothing waits on them.
  await db.delete(pairing).where(lt(pairing.expiresAt, now))
  const ipHash = input.address ? sha256(input.address) : null
  if (ipHash) {
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(pairing).where(eq(pairing.ipHash, ipHash))
    if (n >= CODES_PER_ADDRESS) throw new TooManyCodes('too many codes asked for from here; try again in a few minutes')
  }
  const deviceCode = randomBytes(32).toString('base64url')
  // A user code already in use (rare) is drawn again.
  for (let attempt = 0; ; attempt++) {
    const code = userCode()
    try {
      await db.insert(pairing).values({
        id: crypto.randomUUID(),
        deviceCodeHash: sha256(deviceCode),
        userCode: code,
        name,
        platform: input.platform as Platform,
        ipHash,
        expiresAt: new Date(now.getTime() + PAIRING_TTL_MS),
      })
      return { deviceCode, userCode: code, interval: POLL_INTERVAL_S, expiresIn: PAIRING_TTL_MS / 1000 }
    } catch (error) {
      if (attempt >= 3) throw error
    }
  }
}

/** The pairing a person is about to approve, by its code, while it still waits. */
export async function pendingPairing(db: Db, input: string, now = new Date()) {
  const code = normalizeCode(input)
  if (!code) return undefined
  const [row] = await db.select().from(pairing).where(eq(pairing.userCode, code))
  return row && row.state === 'pending' && row.expiresAt > now ? row : undefined
}

/**
 * A signed-in person approves (or denies) a waiting code: an approved one becomes their machine at the next poll. To
 * approve, they type the code their terminal shows (`typed`): a link someone else sent them can't pair a machine
 * with one click.
 */
export async function decidePairing(db: Db, userId: string, input: string, approve: boolean, now = new Date(), typed?: string): Promise<void> {
  const row = await pendingPairing(db, input, now)
  if (!row) throw new PairingError('that code isn’t waiting: it may have expired; run connect again for a new one')
  if (approve && normalizeCode(typed ?? '') !== row.userCode) throw new CodeMismatch('type the code your own terminal shows to connect')
  const [won] = await db
    .update(pairing)
    .set({ state: approve ? 'approved' : 'denied', userId })
    .where(and(eq(pairing.id, row.id), eq(pairing.state, 'pending')))
    .returning({ id: pairing.id })
  if (!won) throw new PairingError('that code was answered already')
}

/** The code typed to approve isn't the one asked about. */
export class CodeMismatch extends PairingError {}

export type PollResult =
  | { status: 'pending' }
  | { status: 'slow_down' }
  | { status: 'denied' }
  | { status: 'expired' }
  | { status: 'approved'; token: string; machineId: string; userId: string }

/** The runner's poll. An approved code gives the machine's token exactly once; after that it is spent. */
export async function pollPairing(db: Db, deviceCode: unknown, now = new Date()): Promise<PollResult> {
  if (typeof deviceCode !== 'string' || !deviceCode) return { status: 'expired' }
  const [row] = await db
    .select()
    .from(pairing)
    .where(eq(pairing.deviceCodeHash, sha256(deviceCode)))
  if (!row || row.state === 'claimed' || row.expiresAt <= now) return { status: 'expired' }
  if (row.state === 'denied') return { status: 'denied' }
  if (row.lastPolledAt && now.getTime() - row.lastPolledAt.getTime() < (POLL_INTERVAL_S - 1) * 1000) return { status: 'slow_down' }
  await db.update(pairing).set({ lastPolledAt: now }).where(eq(pairing.id, row.id))
  if (row.state === 'pending' || !row.userId) return { status: 'pending' }
  const token = `jsr_${randomBytes(32).toString('base64url')}`
  const machineId = crypto.randomUUID()
  const claimed = await db.transaction(async tx => {
    // Claimed first: two polls at once get one token.
    const [won] = await tx
      .update(pairing)
      .set({ state: 'claimed' })
      .where(and(eq(pairing.id, row.id), eq(pairing.state, 'approved')))
      .returning()
    if (!won) return false
    await tx.insert(machine).values({ id: machineId, userId: row.userId!, name: row.name, platform: row.platform, tokenHash: sha256(token) })
    await tx.update(pairing).set({ machineId }).where(eq(pairing.id, row.id))
    return true
  })
  return claimed ? { status: 'approved', token, machineId, userId: row.userId } : { status: 'expired' }
}
