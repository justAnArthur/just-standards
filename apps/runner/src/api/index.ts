// The web app's runner API: pairing (a device flow), the heartbeat, fix runs and check runs. `fetch` is injectable for tests.
import { z } from 'zod'

export type Fetch = (url: string, init: RequestInit) => Promise<Response>
export type Platform = 'darwin' | 'linux' | 'win32'

/** A request that failed: the server's own sentence when it sent one. `status` is 0 when the server wasn't reached. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The answer's JSON body, when it had one. */
    readonly body?: unknown,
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

/** Why a job doesn't run here: what the app acts on (`reason`, `repos`), and a sentence for the person. */
export interface Refusal {
  /** `untrusted`: something isn't marked. `unverified`: GitHub couldn't say what something is, and nothing else is unmarked: worth another try. */
  reason: 'untrusted' | 'unverified'
  /** Every one that isn't let in, not only the first. `commit` for a pack source. */
  repos: { kind: 'repo' | 'pack'; repo: string; commit?: string; why: 'not-marked' | 'owner-changed' | 'new-commit' | 'unknown' }[]
  message: string
}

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
  /**
   * What this runner does besides fixes: `check` runs check runs, so the app sends this machine its owner's; `trust` runs only
   * what is marked as trusted here, and refuses the rest.
   */
  capabilities: string[]
  /** What is marked here, by GitHub's number of the repo: for the app to know before it sends a job. The runner decides, whatever the app does with it. */
  trusted: { repos: { id: number; repo: string }[]; packs: { id: number; repo: string; commit: string }[] }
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

/** A run's id: it names folders here, so it is one name and nothing that leads out of its folder. */
const RunId = z.string().regex(/^[\w-]{1,80}$/)

/** An app's folder inside its repo: never absolute, never up out of it. */
const AppDir = z
  .string()
  .regex(/^[\w@.-]+(\/[\w@.-]+)*$/)
  .refine(dir => !dir.split('/').includes('..'), 'appDir stays inside the repo')

/** A fix run this machine claimed: the engine workspace to write, and what `standards fix` takes. */
export const Job = z.object({
  id: RunId,
  business: z.object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    name: z.string(),
    packs: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*(@\d+)?$/)),
    waivers: z.array(z.object({ item: z.string(), asset: z.string().optional(), reason: z.string(), until: z.string().optional() })).optional(),
    // only what the engine needs of them: a field this runner doesn't know (a path, a secret's name) goes no further
    assets: z
      .array(
        z.object({
          id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
          kind: z.enum(['website', 'repo']),
          repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
          appDir: AppDir.optional(),
          url: z.url({ protocol: /^https?$/ }).optional(),
          stack: z.string().max(200).optional(),
        }),
      )
      .length(1),
  }),
  asset: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
  items: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/)).min(1),
  /** The engine's worker, as the app sends it: checked when the job runs, so that the run can say what was wrong with it (jobs/worker.ts). */
  worker: z.unknown(),
  sources: z.array(z.object({ id: z.string().regex(/^[\w-]+$/), repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/), sha: z.string().regex(/^[0-9a-f]{7,40}$/) })),
})
export type Job = z.infer<typeof Job>

const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/)
const repoName = z.string().regex(/^[\w.-]+\/[\w.-]+$/)
const itemKey = z.string().regex(/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/)

/** A check run this machine claimed: the engine's business and assets, the cells to fill, and the run's tokens. */
export const CheckJob = z.object({
  id: RunId,
  request: z.object({
    business: z.object({
      id: slug,
      name: z.string(),
      packs: z.array(z.string()),
      waivers: z.array(z.object({ item: z.string(), asset: z.string().optional(), reason: z.string(), until: z.string().optional() })).optional(),
    }),
    sources: z
      .array(z.object({ id: z.string().regex(/^[\w-]+$/), repo: repoName, sha: z.string().regex(/^[0-9a-f]{7,40}$/), token: z.string().optional() }))
      .optional(),
    expected: z.array(z.object({ asset: z.string(), item: z.string(), version: z.number() })).optional(),
    assets: z.array(
      z.object({
        id: slug,
        kind: z.enum(['website', 'repo']),
        url: z.string().optional(),
        repo: repoName.optional(),
        appDir: AppDir.optional(),
        checkBypass: z.string().optional(),
      }),
    ),
    items: z.array(itemKey).optional(),
    onlyAssets: z.array(slug).optional(),
    githubToken: z.string().optional(),
    untrustedSources: z.array(z.string()).optional(),
    packagesToken: z.string().optional(),
  }),
  psiKey: z.string().optional(),
  /** The repo assets to check out: fully for an item that reads history, installed for one that runs tsc. */
  checkouts: z.array(z.object({ asset: slug, history: z.boolean(), install: z.boolean(), npmLatest: z.boolean() })).default([]),
  /**
   * This machine's person isn't an owner of the business's account: the job carries no GitHub App token, and repos,
   * private pack sources and packages are read with their own git and gh sign-in.
   */
  ownCredentials: z.boolean().default(false),
})
export type CheckJob = z.infer<typeof CheckJob>

/** What one asset's checks came to, as the app ends the run from it. */
export interface CheckOutcome {
  asset: string
  exitCode: number
  error?: string
  stderr: string
}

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

/** A check run's report didn't start where the app is (its last answer was lost): the app has `reported` lines. */
export class ReportOutOfStep extends ApiError {
  constructor(readonly reported: number) {
    super(`the app has ${reported} lines of this run`, 409)
    this.name = 'ReportOutOfStep'
  }
}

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
  /**
   * This machine doesn't run the job, with why: the app sends it elsewhere. False when the app doesn't know refusals yet: the
   * run is then finished as failed, saying the same. Asked again after an answer that was lost, the app answers the same.
   */
  refuse(token: string, kind: 'job' | 'check', run: string, refusal: Refusal): Promise<boolean>
  /** The oldest check run waiting for this machine, now running; undefined when none waits. */
  claimCheck(token: string): Promise<CheckJob | undefined>
  /**
   * The engine's next lines of a check run, from line `from`; answers whether to stop (the run ended in the app).
   * ReportOutOfStep when the app is at another line.
   */
  reportCheck(token: string, run: string, report: { from: number; lines: string[] }): Promise<{ stop: boolean }>
  /** What each asset's checks came to: the app ends the run. */
  finishCheck(token: string, run: string, outcomes: CheckOutcome[]): Promise<void>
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
      throw new ApiError(sentence.success ? sentence.data.error : `${path} answered ${response.status} ${response.statusText}`.trim(), response.status, json)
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
    refuse: async (token, kind, run, refusal) => {
      try {
        await post(`/api/v1/runner/${kind === 'job' ? 'jobs' : 'checks'}/${encodeURIComponent(run)}/refuse`, refusal, z.object({ ok: z.literal(true) }), {
          token,
        })
        return true
      } catch (error) {
        if (error instanceof ApiError && (error.status === 404 || error.status === 405)) return false
        throw error
      }
    },
    claimCheck: async token => {
      const body = await post('/api/v1/runner/checks/claim', {}, z.union([z.object({ job: CheckJob }), z.undefined()]), { token, accept: new Set([200, 204]) })
      return body?.job
    },
    reportCheck: async (token, run, report) => {
      try {
        return await post(`/api/v1/runner/checks/${encodeURIComponent(run)}/report`, report, z.object({ stop: z.boolean() }), { token })
      } catch (error) {
        const where =
          error instanceof ApiError && error.status === 409 ? z.object({ reported: z.number().int().nonnegative() }).safeParse(error.body) : undefined
        if (where?.success) throw new ReportOutOfStep(where.data.reported)
        throw error
      }
    },
    finishCheck: async (token, run, outcomes) => {
      await post(`/api/v1/runner/checks/${encodeURIComponent(run)}/finish`, { outcomes }, z.object({ ok: z.literal(true) }), { token })
    },
  }
}
