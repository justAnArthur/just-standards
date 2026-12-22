// Whose code may run on this machine. A repo's linter, its scripts and Claude Code's tools on it run as you, with your
// sign-ins within reach, so you mark each repo you trust, here and nowhere else: the web app can't, and no file of a repo that
// isn't marked can. Whoever controls the web app can run commands in a fix of a marked repo, though: the app starts the fix, can put
// text into what Claude Code is asked, and answers its questions. And a marked repo's code runs as you, so it can mark others.
// A mark is of GitHub's own number of the repo and of its owner, never of a name or a folder, which can change hands. The
// packs a business adds are code too: theirs is marked by the commit, so a new one is asked about again.
import { printable } from '../machine/text.ts'
import { z } from 'zod'
import type { Fetch } from '../api/index.ts'
import { readTrustedFile, writeTrustedFile } from '../config/index.ts'

const Mark = z.strictObject({
  /** GitHub's number of the repo: a rename keeps it; a fork, or a new repo under an old name, has another. */
  id: z.number().int().positive(),
  /** GitHub's number of its owner: a transfer changes who decides what its code is. */
  owner: z.number().int().positive(),
  /** Its name when it was marked, to show. */
  repo: z.string().min(1),
  at: z.string(),
})
const Sha = z.string().regex(/^[0-9a-f]{40}$/)
export const Trusted = z.strictObject({
  /** A file of another version, or with a field this one doesn't know, isn't read as if it said less. */
  version: z.literal(1),
  repos: z.array(Mark),
  /** Pack sources, each at the commit that was shown. */
  packs: z.array(Mark.extend({ commit: Sha })),
})
export type Trusted = z.infer<typeof Trusted>
export type RepoMark = Trusted['repos'][number]
export type PackMark = Trusted['packs'][number]
const NONE: Trusted = { version: 1, repos: [], packs: [] }

/** What is marked. A damaged file is an error: nothing is trusted by it, and it isn't written over. */
export const readTrusted = async (dir: string): Promise<Trusted> => (await readTrustedFile(dir, Trusted)) ?? { ...NONE }

const byName = (a: RepoMark, b: RepoMark) => a.repo.toLowerCase().localeCompare(b.repo.toLowerCase())
const writeTrusted = (dir: string, { repos, packs }: Omit<Trusted, 'version'>) =>
  writeTrustedFile(dir, { version: 1, repos: repos.sort(byName), packs: packs.sort(byName) })

/** A repo as GitHub knows it now. */
export interface Known {
  id: number
  owner: number
  /** `owner/name` as it is now, whatever it was asked for as. */
  repo: string
  defaultBranch: string
  fork: boolean
}

const NAME = /^(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}$)[\w.-]+$/
const Repo = z.object({
  id: z.number().int().positive(),
  full_name: z.string().regex(NAME),
  owner: z.object({ id: z.number().int().positive() }),
  default_branch: z.string().min(1),
  fork: z.boolean(),
})

/** GitHub couldn't say: without its word nothing is trusted. */
export class Unknown extends Error {}
/** GitHub shows no such thing to any of the sign-ins here. */
class Missing extends Unknown {}

const API = 'https://api.github.com'

/** How GitHub is asked: with each sign-in that may read the repo in turn, then without one, as a public repo needs none. */
export interface Asking {
  fetch: Fetch
  tokens: (string | undefined)[]
}

async function ask<T>(path: string, schema: z.ZodType<T>, { fetch, tokens }: Asking): Promise<T> {
  let why: Unknown | undefined
  for (const token of [...new Set(tokens.filter(Boolean)), undefined]) {
    let response: Response
    try {
      response = await fetch(`${API}${path}`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'just-standards-runner', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        signal: AbortSignal.timeout(30_000),
      })
    } catch (error) {
      throw new Unknown(`GitHub couldn't be reached: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (response.ok) {
      const parsed = schema.safeParse(await response.json().catch(() => undefined))
      if (!parsed.success) throw new Unknown('GitHub answered something unexpected')
      return parsed.data
    }
    await response.body?.cancel()
    // the first sign-in's answer says the most: without one, every private repo is missing
    why ??=
      response.status === 404
        ? new Missing('GitHub shows it to none of the sign-ins here (`gh auth login`)')
        : new Unknown(`GitHub answered ${response.status}`)
  }
  throw why
}

/** What `owner/name` is now: GitHub leads an old name to the renamed repo, unless another has taken it since. */
export async function known(repo: string, asking: Asking): Promise<Known> {
  if (!NAME.test(repo)) throw new Unknown(`${repo} is no owner/name`)
  const found = await ask(`/repos/${repo}`, Repo, asking)
  return { id: found.id, owner: found.owner.id, repo: found.full_name, defaultBranch: found.default_branch, fork: found.fork }
}

/** What a repo's number is now: a name may lead to another repo by the time it is asked for again. */
export async function byId(id: number, asking: Asking): Promise<Known> {
  const found = await ask(`/repositories/${id}`, Repo, asking)
  if (found.id !== id) throw new Unknown('GitHub answered for another repo')
  return { id, owner: found.owner.id, repo: found.full_name, defaultBranch: found.default_branch, fork: found.fork }
}

/**
 * Whether a commit is in the history of the repo's default branch, as GitHub says. A commit of a fork's pull request isn't
 * until it is merged, though GitHub serves it under the repo's own name; nor is one from a remote that only claims to be the repo.
 */
export async function inDefaultBranch(repo: Known, commit: string, asking: Asking): Promise<boolean> {
  if (!Sha.safeParse(commit).success) return false
  const Compared = z.object({ status: z.enum(['ahead', 'behind', 'identical', 'diverged']) })
  try {
    const { status } = await ask(`/repositories/${repo.id}/compare/${commit}...${encodeURIComponent(repo.defaultBranch)}`, Compared, asking)
    return status === 'ahead' || status === 'identical'
  } catch (error) {
    // a commit the repo doesn't have is answered like a repo that isn't there: the repo is, so it is the commit
    if (error instanceof Missing) return false
    throw error
  }
}

/** The pull requests of a branch of the repo itself, newest first: whether each is open, and the commit it has. */
export async function pullsOf(repo: Known, branch: string, asking: Asking) {
  const Pulls = z.array(z.object({ state: z.string(), head: z.object({ sha: Sha }) }))
  const of = new URLSearchParams({ state: 'all', head: `${repo.repo.split('/')[0]}:${branch}` })
  return (await ask(`/repositories/${repo.id}/pulls?${of}`, Pulls, asking)).map(({ state, head }) => ({ open: state !== 'closed', head: head.sha }))
}

/** The same, of a length that fits a line. */
const plain = (text: string) => printable(text).slice(0, 120)

/** A commit as it is shown before its repo's packs are marked; a short one is made whole. */
export async function commitOf(repo: Known, commit: string, asking: Asking) {
  const Commit = z.object({ sha: Sha, commit: z.object({ message: z.string(), author: z.object({ name: z.string(), date: z.string() }).nullable() }) })
  if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new Unknown(`${commit} is no commit`)
  const { sha, commit: said } = await ask(`/repositories/${repo.id}/commits/${commit}`, Commit, asking)
  return {
    sha,
    title: plain(said.message.split('\n')[0]!),
    author: plain(said.author?.name ?? 'nobody named'),
    date: plain(said.author?.date.slice(0, 10) ?? ''),
  }
}

const now = ({ id, owner, repo }: Known, at: Date) => ({ id, owner, repo, at: at.toISOString() })

export async function trustRepo(dir: string, repo: Known, at: Date) {
  const { repos, packs } = await readTrusted(dir)
  await writeTrusted(dir, { repos: [...repos.filter(({ id }) => id !== repo.id), now(repo, at)], packs })
}

/** One commit of a pack source at a time: marking the next one takes the mark off the last. */
export async function trustPack(dir: string, repo: Known, commit: string, at: Date) {
  const { repos, packs } = await readTrusted(dir)
  await writeTrusted(dir, { repos, packs: [...packs.filter(({ id }) => id !== repo.id), { ...now(repo, at), commit }] })
}

/** Takes the mark off by the name it is listed under, or GitHub's number: GitHub isn't asked, the repo may be gone. What was marked, if anything. */
export async function untrust(dir: string, kind: 'repos' | 'packs', name: string): Promise<RepoMark | undefined> {
  const all = await readTrusted(dir)
  const found = all[kind].find(one => one.repo.toLowerCase() === name.toLowerCase() || String(one.id) === name)
  if (found) await writeTrusted(dir, { ...all, [kind]: all[kind].filter(one => one !== found) })
  return found
}

/** Code a job would run here: a repo it works on, or a source of packs at a commit. */
export type Wanted =
  { kind: 'repo'; repo: string; tokens?: (string | undefined)[] } | { kind: 'pack'; repo: string; commit: string; tokens?: (string | undefined)[] }

/** Why a job doesn't run here: what the app acts on (`reason`, `repos`), and a sentence for the person. */
export interface Refusal {
  /** `untrusted`: something isn't marked. `unverified`: GitHub couldn't say what something is, and nothing else is unmarked: worth another try. */
  reason: 'untrusted' | 'unverified'
  /** Every one that isn't let in, not only the first. `commit` for a pack source. */
  repos: { kind: 'repo' | 'pack'; repo: string; commit?: string; why: 'not-marked' | 'owner-changed' | 'new-commit' | 'unknown' }[]
  message: string
}

/** What was let in: each repo as GitHub knows it, by the name the job gave it in lower case, and the whole commit each pack source is marked at. */
export interface Admitted {
  repos: Map<string, Known>
  packs: Map<string, { known: Known; commit: string }>
}

export interface Gate {
  admit(wanted: Wanted[]): Promise<{ admitted: Admitted } | { refusal: Refusal }>
  /**
   * Why a marked repo's code may not run after all, asked again right before it does; undefined when it may. The repo with that
   * number must still have the owner it was marked with, the mark must still be there, and the commit must be the repo's own.
   */
  stands(repo: Known, commit: string, tokens: (string | undefined)[]): Promise<string | undefined>
  /** The same of a pack source: at the commit it is marked at. */
  packStands(repo: Known, commit: string, tokens: (string | undefined)[]): Promise<string | undefined>
}

/** The gate every job goes through before anything of it is cloned, installed or run. */
export function gate(dir: string, fetch: Fetch): Gate {
  const admit: Gate['admit'] = async wanted => {
    const admitted: Admitted = { repos: new Map(), packs: new Map() }
    if (!wanted.length) return { admitted }
    const no: Refusal['repos'] = []
    const said: string[] = []
    const marks: string[] = []
    const refuse = (one: Refusal['repos'][number], sentence: string, mark?: string) => {
      no.push(one)
      said.push(sentence)
      if (mark) marks.push(`\`just-standards-runner trust ${mark}\``)
    }
    let marked = NONE
    let damaged = ''
    try {
      marked = await readTrusted(dir)
    } catch (error) {
      damaged = ` (${error instanceof Error ? error.message : String(error)})`
    }
    const seen = new Set<string>()
    for (const one of wanted) {
      const key = `${one.kind} ${one.repo.toLowerCase()} ${one.kind === 'pack' ? one.commit : ''}`
      if (seen.has(key)) continue
      seen.add(key)
      const asked = { kind: one.kind, repo: one.repo, ...(one.kind === 'pack' ? { commit: one.commit } : {}) }
      let found: Known
      try {
        found = await known(one.repo, { fetch, tokens: one.tokens ?? [] })
      } catch (error) {
        if (!(error instanceof Unknown)) throw error
        refuse({ ...asked, why: 'unknown' }, `couldn't tell what ${one.repo} is: ${error.message}`)
        continue
      }
      const what = one.kind === 'pack' ? `the packs of ${found.repo} at ${one.commit.slice(0, 12)}` : found.repo
      const how = one.kind === 'pack' ? `pack ${found.repo}@${one.commit}` : found.repo
      const refusing = { ...asked, repo: found.repo }
      const mark = (one.kind === 'pack' ? marked.packs : marked.repos).find(({ id }) => id === found.id)
      if (!mark)
        refuse({ ...refusing, why: 'not-marked' }, `${what} ${one.kind === 'pack' ? "aren't" : "isn't"} marked as trusted on this computer${damaged}`, how)
      else if (mark.owner !== found.owner) refuse({ ...refusing, why: 'owner-changed' }, `${found.repo} has another owner than when you marked it`, how)
      else if (one.kind === 'repo') admitted.repos.set(one.repo.toLowerCase(), found)
      else {
        const { commit } = mark as PackMark
        // the mark's whole commit is what runs, so a short one that fits two is the one that was shown
        if (commit.startsWith(one.commit)) admitted.packs.set(one.repo.toLowerCase(), { known: found, commit })
        else
          refuse(
            { ...refusing, why: 'new-commit' },
            `you marked the packs of ${found.repo} at ${commit.slice(0, 12)}, and this run wants ${one.commit.slice(0, 12)}`,
            how,
          )
      }
    }
    if (!no.length) return { admitted }
    return {
      refusal: {
        reason: marks.length ? 'untrusted' : 'unverified',
        repos: no,
        message: `this run didn't start on this computer: ${said.join('; ')}.${
          marks.length ? ` What is marked runs as you, with your sign-ins within reach. To let it, run on this computer: ${marks.join(', ')}` : ''
        }`,
      },
    }
  }
  /** The repo as it is now, when it is still the marked one; else why not. */
  const still = async (kind: 'repos' | 'packs', repo: Known, tokens: (string | undefined)[]) => {
    const now = await byId(repo.id, { fetch, tokens })
    const mark = (await readTrusted(dir))[kind].find(({ id }) => id === repo.id)
    if (!mark) return `${now.repo} isn't marked any more`
    return mark.owner === now.owner ? { now, mark } : `${now.repo} has another owner than when you marked it`
  }
  const said = async (why: () => Promise<string | undefined>) => {
    try {
      return await why()
    } catch (error) {
      if (!(error instanceof Unknown)) throw error
      return `couldn't tell whether it is still the repo you marked: ${error.message}`
    }
  }
  return {
    admit,
    stands: (repo, commit, tokens) =>
      said(async () => {
        const found = await still('repos', repo, tokens)
        if (typeof found === 'string') return found
        if (await inDefaultBranch(found.now, commit, { fetch, tokens })) return undefined
        return `its commit ${commit.slice(0, 12) || '(none)'} isn't in the ${found.now.defaultBranch} branch of ${found.now.repo}, as GitHub has it`
      }),
    packStands: (repo, commit, tokens) =>
      said(async () => {
        const found = await still('packs', repo, tokens)
        if (typeof found === 'string') return found
        return (found.mark as PackMark).commit === commit ? undefined : `the packs of ${found.now.repo} aren't marked at ${commit.slice(0, 12)} any more`
      }),
  }
}
