import { env } from '../../env/index.ts'
import { RunError } from '../../shell/index.ts'
import type { Worker } from '../../workspace/index.ts'

/**
 * What a worker and its reviewer sign in with beside their profile: nothing, or the API key of a worker whose `auth` says so, whose account pays
 * then. Neither stands in for the other.
 */
export function signIn(worker: Worker): { ANTHROPIC_API_KEY?: string } {
  if (worker.auth !== 'api_key') return {}
  const { ANTHROPIC_API_KEY } = env()
  if (!ANTHROPIC_API_KEY)
    throw new RunError(
      `${worker.id} signs in with an API key (auth: api_key), and ANTHROPIC_API_KEY isn't set here. What it asks is charged to that key; without \`auth\` it uses the login of ${worker.profile}`,
    )
  return { ANTHROPIC_API_KEY }
}
