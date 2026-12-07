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
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  label: z.string(),
  profile: z.string(),
  model: z.string(),
  effort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']),
  permissionMode: z.enum(['manual', 'acceptEdits', 'auto', 'dontAsk', 'plan', 'bypassPermissions']),
  allow: z.array(z.string()),
})
export type Worker = z.infer<typeof Worker>

/** A fix run this machine claimed: the engine workspace to write, and what `standards fix` takes. */
export const Job = z.object({
  id: z.string().min(1),
  business: z
    .object({
      id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
      name: z.string(),
      packs: z.array(z.string()),
      assets: z.array(z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/), kind: z.string(), repo: z.string() }).loose()).length(1),
    })
    .loose(),
  asset: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  items: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/)).min(1),
  /** The engine's worker, as `workers.yml` holds it. */
  worker: z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/) }).loose(),
  sources: z.array(z.object({ id: z.string().regex(/^[\w-]+$/), repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/), sha: z.string().regex(/^[0-9a-f]{7,40}$/) })),
})
export type Job = z.infer<typeof Job>

export type LineKind = 'claude' | 'reviewer' | 'review' | 'run' | 'check' | 'runner' | 'proposal'

export const ReportAnswer = z.object({
  stop: z.boolean(),
  answers: z.array(
    z.object({
      requestId: z.string(),
      behavior: z.enum(['allow', 'deny']),
      message: z.string().optional(),
      input: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
})
export type ReportAnswer = z.infer<typeof ReportAnswer>

/** The web app ended the run (stopped, or found lost): the runner stops it too. */
export class RunEnded extends ApiError {}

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
  /** The oldest fix run waiting for this machine, now running; undefined when none waits. */
  claim(token: string): Promise<Job | undefined>
  /** New lines of a run; answers the app's answers and whether to stop. */
  report(token: string, run: string, report: { from: number; lines: { kind: LineKind; line: string }[]; acked: string[] }): Promise<ReportAnswer>
  /** How a run ended, when `standards fix` couldn't say. */
  finish(token: string, run: string, state: 'done' | 'failed' | 'stopped', error?: string): Promise<void>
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
        // A request that hangs would hold up the heartbeat and a run's reports.
        signal: AbortSignal.timeout(30_000),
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
    claim: async token => {
      const body = await post('/api/v1/runner/jobs/claim', {}, z.union([z.object({ job: Job }), z.undefined()]), { token, accept: new Set([200, 204]) })
      return body?.job
    },
    report: async (token, run, report) => {
      try {
        return await post(`/api/v1/runner/jobs/${encodeURIComponent(run)}/report`, report, ReportAnswer, { token })
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) throw new RunEnded(error.message, 409)
        throw error
      }
    },
    finish: async (token, run, state, error) => {
      await post(`/api/v1/runner/jobs/${encodeURIComponent(run)}/finish`, { state, ...(error ? { error } : {}) }, z.object({ ok: z.literal(true) }), { token })
    },
  }
}
