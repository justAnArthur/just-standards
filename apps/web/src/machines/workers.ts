// Worker presets: per machine, the Claude Code profile and settings a fix runs with there. The app keeps them; the
// runner gets them with each heartbeat.
import { and, asc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { type Db, schema } from '../db/index.ts'
import { machineOf } from './machines.ts'

const { worker } = schema

export const WorkerInput = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/, 'an id is lower-case letters, digits and hyphens'),
  label: z.string().trim().min(1, 'a label is 1 to 60 characters').max(60, 'a label is 1 to 60 characters'),
  profile: z.string().trim().min(1, 'pick a Claude Code profile').max(300),
  model: z
    .string()
    .trim()
    .regex(/^[\w.:-]{1,80}$/, 'a model is like sonnet, opus or claude-opus-5-5'),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']),
  // bypassPermissions runs unchecked only on a machine whose owner allowed it there (`just-standards-runner bypass on`);
  // elsewhere the runner asks in the app instead. The web app alone can't make a run unchecked on someone's machine.
  permissionMode: z.enum(['manual', 'acceptEdits', 'auto', 'dontAsk', 'plan', 'bypassPermissions']),
  allow: z
    .array(z.string().trim().min(1).max(200))
    .max(100)
    .default([])
    // A rule that lets every command through would make the permission mode moot: ask in the app instead.
    .refine(
      rules => !rules.some(rule => /^(\*|Bash|Bash\((\*|:\*|\*:\*)?\))$/.test(rule)),
      'an allow rule names commands; Bash or * alone would allow anything',
    ),
  maxCostUsd: z.coerce.number().int('a cost cap is whole dollars').min(1, 'a cost cap is $1 to $500').max(500, 'a cost cap is $1 to $500').default(10),
})
export type WorkerInput = z.infer<typeof WorkerInput>

/** The preset a machine gets at its first heartbeat, on its signed-in profile. */
export const DEFAULT_WORKER: Omit<WorkerInput, 'profile'> = {
  id: 'default',
  label: 'Default',
  model: 'sonnet',
  effort: 'medium',
  permissionMode: 'acceptEdits',
  allow: [],
  maxCostUsd: 10,
}

export type WorkerRow = typeof worker.$inferSelect

export const workersOf = (db: Db, machineId: string) => db.select().from(worker).where(eq(worker.machineId, machineId)).orderBy(asc(worker.label))

/** Adds or replaces one of the person's machine's presets. */
export async function saveWorker(db: Db, userId: string, machineId: string, input: unknown): Promise<WorkerInput> {
  const owned = await machineOf(db, userId, machineId)
  if (!owned) throw new Error('no such machine of yours')
  const preset = WorkerInput.parse(input)
  const profiles = (owned.profiles as { configDir: string }[]).map(p => p.configDir)
  if (profiles.length && !profiles.includes(preset.profile)) throw new Error(`the profile is one this machine reported: ${profiles.join(', ')}`)
  await db
    .insert(worker)
    .values({ machineId, ...preset })
    .onConflictDoUpdate({ target: [worker.machineId, worker.id], set: { ...preset } })
  return preset
}

export async function removeWorker(db: Db, userId: string, machineId: string, workerId: string): Promise<void> {
  if (!(await machineOf(db, userId, machineId))) throw new Error('no such machine of yours')
  await db.delete(worker).where(and(eq(worker.machineId, machineId), eq(worker.id, workerId)))
  await db
    .update(schema.membership)
    .set({ defaultWorker: null })
    .where(and(eq(schema.membership.userId, userId), eq(schema.membership.defaultWorker, `${machineId}:${workerId}`)))
}
