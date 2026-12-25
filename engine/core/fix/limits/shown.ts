import { withoutSecrets } from '../../secrets/index.ts'
import { secretsHeld, type Workspace } from '../../workspace/index.ts'

/**
 * What a program, a service or an error said, for a record and its events, which others read: without secrets, then no
 * longer than `max`, from its start or, with a negative one, its end. Without knowing what to keep out of it, it isn't shown.
 */
export async function shown(ws: Pick<Workspace, 'dir'>, said: string, max = said.length) {
  let held: string[]
  try {
    held = await secretsHeld(ws)
  } catch {
    return "the reason isn't shown: the workspace's secrets.yml can't be read, so a secret in it couldn't be kept out"
  }
  const text = withoutSecrets(said, held).trim()
  return max < 0 ? text.slice(max) : text.slice(0, max)
}
