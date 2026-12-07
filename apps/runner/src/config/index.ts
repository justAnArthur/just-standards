// The runner's files in its config dir: config.json (the machine's token, mode 600) and state.json (the last heartbeat).
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

export const Config = z.object({
  /** The web app this machine is paired with. */
  url: z.url(),
  machineId: z.string().min(1),
  /** The machine's bearer token (`jsr_…`). Never printed. */
  token: z.string().min(1),
  /** The GitHub login that approved the pairing. */
  owner: z.string().min(1),
  /**
   * Fix runs may skip Claude Code's permission prompts when their preset says so. Only `just-standards-runner bypass on`
   * on this machine sets it: the web app alone can't make a run unchecked here.
   */
  allowBypass: z.boolean().optional(),
  /** The machine's name, as shown in the web app. */
  name: z.string().min(1),
})
export type Config = z.infer<typeof Config>

/** What the last heartbeat said, for `status`. */
export const State = z.object({
  at: z.string(),
  ok: z.boolean(),
  message: z.string(),
  /** The web app revoked or doesn't know the token. */
  disconnected: z.boolean().optional(),
})
export type State = z.infer<typeof State>

export const configPath = (dir: string) => join(dir, 'config.json')
export const statePath = (dir: string) => join(dir, 'state.json')
export const logPath = (dir: string) => join(dir, 'runner.log')

/** The saved config; undefined when this machine isn't connected. A damaged file is an error naming it. */
export async function readConfig(dir: string): Promise<Config | undefined> {
  return readJson(configPath(dir), Config)
}

/** Writes the config readable by this user only (600), in a folder only this user can list (700). */
export async function writeConfig(dir: string, config: Config): Promise<void> {
  await writePrivate(configPath(dir), Config.parse(config))
}

/** Removes the config and the last heartbeat; true when there was a config. */
export async function clearConfig(dir: string): Promise<boolean> {
  const had = (await readConfig(dir).catch(() => 'damaged')) !== undefined
  await rm(configPath(dir), { force: true })
  await rm(statePath(dir), { force: true })
  return had
}

export async function readState(dir: string): Promise<State | undefined> {
  return readJson(statePath(dir), State).catch(() => undefined)
}

export async function writeState(dir: string, state: State): Promise<void> {
  await writePrivate(statePath(dir), state)
}

async function readJson<T>(path: string, schema: z.ZodType<T>): Promise<T | undefined> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
  const parsed = schema.safeParse(safeJson(text))
  if (!parsed.success) throw new Error(`${path} is damaged; run \`just-standards-runner connect\` again`)
  return parsed.data
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

async function writePrivate(path: string, value: unknown): Promise<void> {
  const dir = join(path, '..')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  // mkdir's mode applies only when it creates the dir; one made earlier (or by hand) is made private too.
  await chmod(dir, 0o700)
  // Written beside it, then renamed over it: a crash midway never leaves half a token.
  const temp = `${path}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  await chmod(temp, 0o600)
  await rename(temp, path)
}
