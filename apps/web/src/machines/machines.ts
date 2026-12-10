// A person's machines: found by the runner's token, kept current by its heartbeat, revoked from the app.
import { and, asc, eq, isNull, like } from 'drizzle-orm'
import { z } from 'zod'
import { type Db, schema } from '../db/index.ts'
import { sha256 } from './pairing.ts'
import { DEFAULT_WORKER, workersOf } from './workers.ts'

const { machine, worker } = schema

/** A machine counts as online while its last heartbeat is this recent. */
export const ONLINE_MS = 2 * 60_000
/** How often the runner is asked to beat. */
export const HEARTBEAT_S = 30

export type Machine = typeof machine.$inferSelect

/** What a runner may say it can do: `check` runs check runs (just-standards-runner 0.7 and later). */
export const CAPABILITIES: readonly string[] = ['check']

/** The live machine a runner's `Authorization: Bearer jsr_…` names; undefined for a missing, unknown or revoked token. */
export async function machineByToken(db: Db, authorization: string | null): Promise<Machine | undefined> {
  const token = authorization?.match(/^Bearer (jsr_[\w-]{20,})$/)?.[1]
  if (!token) return undefined
  const [row] = await db
    .select()
    .from(machine)
    .where(and(eq(machine.tokenHash, sha256(token)), isNull(machine.revokedAt)))
  return row
}

const Profile = z.object({ configDir: z.string().max(300), label: z.string().max(100), signedIn: z.boolean(), account: z.string().max(200).optional() })
const Checkout = z.object({
  repo: z
    .string()
    .max(140)
    .regex(/^[\w.-]+\/[\w.-]+$/),
  path: z.string().max(500),
})
export const HeartbeatBody = z.object({
  version: z.string().max(40).optional(),
  platform: z.string().max(20).optional(),
  profiles: z.array(Profile).max(50).default([]),
  checkouts: z.array(Checkout).max(2000).default([]),
  /** What the runner can do besides fixes; a newer runner's capabilities this app doesn't know are left out. */
  capabilities: z
    .array(z.string().max(40))
    .max(20)
    .default([])
    .transform(list => [...new Set(list.filter(capability => CAPABILITIES.includes(capability)))]),
})

/** Records a heartbeat and answers with the machine's worker presets; a machine's first gets the default preset. */
export async function heartbeat(db: Db, row: Machine, body: unknown, now = new Date()) {
  const parsed = HeartbeatBody.parse(body)
  await db
    .update(machine)
    .set({ lastSeenAt: now, version: parsed.version ?? row.version, profiles: parsed.profiles, checkouts: parsed.checkouts, capabilities: parsed.capabilities })
    .where(eq(machine.id, row.id))
  let workers = await workersOf(db, row.id)
  // Only a machine's first heartbeat gets the default: removing every preset later sticks.
  if (!workers.length && !row.lastSeenAt) {
    const profile = parsed.profiles.find(p => p.signedIn)?.configDir ?? parsed.profiles[0]?.configDir ?? '~/.claude'
    await db
      .insert(worker)
      .values({ machineId: row.id, ...DEFAULT_WORKER, profile })
      .onConflictDoNothing()
    workers = await workersOf(db, row.id)
  }
  return { machineId: row.id, workers, pollAfter: HEARTBEAT_S }
}

export interface MachineView {
  id: string
  name: string
  platform: string
  version: string | null
  online: boolean
  lastSeenAt: Date | null
  profiles: z.infer<typeof Profile>[]
  checkouts: z.infer<typeof Checkout>[]
  createdAt: Date
}

/** The person's machines, by name, revoked ones left out. */
export async function machinesOf(db: Db, userId: string, now = new Date()): Promise<MachineView[]> {
  const rows = await db
    .select()
    .from(machine)
    .where(and(eq(machine.userId, userId), isNull(machine.revokedAt)))
    .orderBy(asc(machine.name))
  return rows.map(row => ({
    id: row.id,
    name: row.name,
    platform: row.platform,
    version: row.version,
    online: Boolean(row.lastSeenAt && now.getTime() - row.lastSeenAt.getTime() < ONLINE_MS),
    lastSeenAt: row.lastSeenAt,
    profiles: row.profiles as MachineView['profiles'],
    checkouts: row.checkouts as MachineView['checkouts'],
    createdAt: row.createdAt,
  }))
}

/** One of the person's machines; undefined when it isn't theirs. */
export async function machineOf(db: Db, userId: string, machineId: string): Promise<Machine | undefined> {
  const [row] = await db
    .select()
    .from(machine)
    .where(and(eq(machine.id, machineId), eq(machine.userId, userId), isNull(machine.revokedAt)))
  return row
}

/** Disconnects a machine: its token stops working at once. */
export async function revokeMachine(db: Db, userId: string, machineId: string, now = new Date()): Promise<void> {
  const [gone] = await db
    .update(machine)
    .set({ revokedAt: now })
    .where(and(eq(machine.id, machineId), eq(machine.userId, userId)))
    .returning({ id: machine.id })
  // Its presets can't be anyone's default any more.
  if (gone)
    await db
      .update(schema.membership)
      .set({ defaultWorker: null })
      .where(and(eq(schema.membership.userId, userId), like(schema.membership.defaultWorker, `${machineId}:%`)))
}
