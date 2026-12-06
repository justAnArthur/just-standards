// The web app's runner API: pairing (a device flow) and the heartbeat. `fetch` is injectable for tests.
import { z } from 'zod'

export type Fetch = (url: string, init: RequestInit) => Promise<Response>
export type Platform = 'darwin' | 'linux' | 'win32'

/** A request that failed: the server's own sentence when it sent one. `status` is 0 when the server wasn't reached. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

/** The web app revoked or doesn't know this machine's token. */
export class Disconnected extends ApiError {
  constructor() {
    super('this machine was disconnected; run `just-standards-runner connect` again', 401)
    this.name = 'Disconnected'
  }
}

export const PairStart = z.object({
  deviceCode: z.string().min(1),
  userCode: z.string().min(1),
  verificationUri: z.string(),
  verificationUriComplete: z.string(),
  interval: z.number().positive(),
  expiresIn: z.number().positive(),
})
export type PairStart = z.infer<typeof PairStart>

export const PairPoll = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending') }),
  z.object({ status: z.literal('slow_down') }),
  z.object({ status: z.literal('denied') }),
  z.object({ status: z.literal('expired') }),
  z.object({ status: z.literal('approved'), token: z.string().min(1), machineId: z.string().min(1), owner: z.string().min(1) }),
])
export type PairPoll = z.infer<typeof PairPoll>

export interface Profile {
  configDir: string
  label: string
  signedIn: boolean
  account?: string
}

export interface Checkout {
  repo: string
  path: string
}

export interface HeartbeatBody {
  version: string
  platform: Platform
  profiles: Profile[]
  checkouts: Checkout[]
}

/** A worker preset the owner keeps for this machine (used to run fixes in step 3b). */
export const Worker = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  label: z.string(),
  profile: z.string(),
  model: z.string(),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']),
  permissionMode: z.enum(['manual', 'acceptEdits', 'auto', 'dontAsk', 'plan']),
  allow: z.array(z.string()),
})
export type Worker = z.infer<typeof Worker>

export const Heartbeat = z.object({
  machineId: z.string(),
  workers: z.array(Worker),
  pollAfter: z.number().positive(),
})
export type Heartbeat = z.infer<typeof Heartbeat>

export interface Api {
  pairStart(body: { name: string; platform: Platform }): Promise<PairStart>
  pairPoll(deviceCode: string): Promise<PairPoll>
  heartbeat(token: string, body: HeartbeatBody): Promise<Heartbeat>
  /** Revokes this machine's token in the web app. */
  disconnect(token: string): Promise<void>
}

/** Statuses the pairing poll answers with a `{ status }` body rather than an error. */
const pollStatuses = new Set([200, 202, 403, 410, 429])

export function api(baseUrl: string, fetchFn: Fetch = fetch): Api {
  const base = baseUrl.replace(/\/+$/, '')

  async function post<T>(path: string, body: unknown, schema: z.ZodType<T>, opts: { token?: string; accept?: Set<number> } = {}): Promise<T> {
    const url = `${base}${path}`
    let response: Response
    try {
      response = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
        body: JSON.stringify(body),
      })
    } catch (error) {
      throw new ApiError(`could not reach ${base}: ${error instanceof Error ? error.message : String(error)}`, 0)
    }
    const json: unknown = await response.json().catch(() => undefined)
    // Only the app's own refusal ({ error }) disconnects: a proxy's or a deployment protection's 401 is backed off.
    if (response.status === 401 && opts.token && z.object({ error: z.string() }).safeParse(json).success) throw new Disconnected()
    if (!(opts.accept ?? new Set([200])).has(response.status)) {
      const sentence = z.object({ error: z.string() }).safeParse(json)
      throw new ApiError(sentence.success ? sentence.data.error : `${path} answered ${response.status} ${response.statusText}`.trim(), response.status)
    }
    const parsed = schema.safeParse(json)
    if (!parsed.success) throw new ApiError(`${path} answered with an unexpected body (${response.status}); is ${base} a just-standards app?`, response.status)
    return parsed.data
  }

  return {
    pairStart: body => post('/api/v1/pair/start', body, PairStart),
    pairPoll: deviceCode => post('/api/v1/pair/poll', { deviceCode }, PairPoll, { accept: pollStatuses }),
    heartbeat: (token, body) => post('/api/v1/runner/heartbeat', body, Heartbeat, { token }),
    disconnect: async token => {
      await post('/api/v1/runner/disconnect', {}, z.object({ status: z.literal('disconnected') }), { token })
    },
  }
}
