// Running a local tool with a deadline, and spacing requests to a public service: for checks that run scanners.

import { dirname, join } from 'node:path'
import { scanRun, STOP_GRACE_MS } from '../../core/checks/index.ts'
import { BUN_ALONE } from '../../core/env/index.ts'
import { exec as execTool, type Ran } from '../../core/shell/index.ts'

/** git settings for one command, on its command scope (`GIT_CONFIG_COUNT`), after those `environment` already gives. */
export { withSettings } from '../../core/shell/index.ts'

export type { Ran }
export { listed } from '../evidence.ts'

/** The shell's `exec`; in a scan with a time limit, the program is stopped when the time is up. */
export const exec = (cmd: string[], options: Parameters<typeof execTool>[1]) => {
  const signal = scanRun()?.signal
  return execTool(cmd, { ...(signal ? { signal, graceMs: STOP_GRACE_MS } : {}), ...options })
}

/**
 * The command that runs a tool the engine brings itself, at the version its package.json pins: never the checked repo's
 * own, which may be any program under that name. Throws when the tool isn't installed beside the engine at that version.
 */
export async function ownTool(name: 'jscpd'): Promise<string[]> {
  const manifest = Bun.resolveSync(`${name}/package.json`, import.meta.dir)
  const { bin, version } = (await Bun.file(manifest).json()) as { bin: Record<string, string>; version: string }
  const { dependencies } = (await Bun.file(join(import.meta.dir, '../../../package.json')).json()) as { dependencies: Record<string, string> }
  if (version !== dependencies[name]) throw new Error(`found ${name} ${version}, not the ${dependencies[name]} just-standards pins`)
  return [process.execPath, ...BUN_ALONE, join(dirname(manifest), bin[name] as string)]
}

/** Text without terminal colors, for evidence. */
// eslint-disable-next-line no-control-regex -- ANSI colour codes start with ESC (\x1b): matching it is the point
export const plain = (text: string) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')

const last = new Map<string, number>()
const turns = new Map<string, Promise<void>>()

/**
 * Waits until `gapMs` have passed since the last request to `key` started, one caller at a time: a public service's
 * fair use (the Nu checker) in one process, however many items and assets ask at once.
 */
export function spaced(key: string, gapMs: number): Promise<void> {
  const previous = turns.get(key) ?? Promise.resolve()
  const turn = previous.then(async () => {
    const wait = (last.get(key) ?? 0) + gapMs - Date.now()
    if (wait > 0) await Bun.sleep(wait)
    last.set(key, Date.now())
  })
  turns.set(key, turn)
  return turn
}
