// For tests: a stand-in for GitHub's API, and a runner's folder with repos marked.
import type { Fetch } from '../api/index.ts'
import { type Trusted } from './index.ts'
import { writeTrustedFile } from '../config/index.ts'

export interface FakeRepo {
  id: number
  owner: number
  /** Its name now. */
  repo: string
  /** Commits in its default branch, the newest last. */
  main?: string[]
  /** Commits GitHub serves under its name all the same: a fork's pull request. */
  others?: string[]
  /** Only this token sees it. */
  token?: string
  /** Names it had, which lead to it while nobody else has them. */
  was?: string[]
  fork?: boolean
  /** Pull requests of its own branches: the commit each has. */
  pulls?: { branch: string; state: 'open' | 'closed'; head: string }[]
}

/** A commit by a letter: forty of it. */
export const sha = (letter: string) => letter.repeat(40)

/** Answers as api.github.com does for `repos`, which a test may change as it goes; `asked` is every path it was asked for. */
export function fakeGithub(repos: FakeRepo[]): { fetch: Fetch; asked: string[]; repos: FakeRepo[] } {
  const asked: string[] = []
  const fetch: Fetch = async (url, init) => {
    const { origin, pathname, searchParams } = new URL(url)
    if (origin !== 'https://api.github.com') throw new Error(`not GitHub: ${url}`)
    asked.push(pathname)
    const parts = pathname.split('/').slice(1)
    const number = parts[0] === 'repositories' ? Number(parts[1]) : undefined
    const [what, rest = ''] = parts.slice(number ? 2 : 3)
    const full = parts.slice(1, 3).join('/').toLowerCase()
    const token = new Headers(init.headers).get('authorization')?.replace('Bearer ', '')
    const found = number
      ? repos.find(one => one.id === number)
      : (repos.find(one => one.repo.toLowerCase() === full) ?? repos.find(one => one.was?.some(old => old.toLowerCase() === full)))
    const missing = Response.json({ message: 'Not Found' }, { status: 404 })
    if (!found || (found.token && found.token !== token)) return missing
    const main = found.main ?? []
    const others = found.others ?? []
    if (!what) return Response.json({ id: found.id, full_name: found.repo, owner: { id: found.owner }, default_branch: 'main', fork: found.fork ?? false })
    if (what === 'pulls') {
      const of = (found.pulls ?? []).filter(({ branch }) => searchParams.get('head') === `${found.repo.split('/')[0]}:${branch}`)
      return Response.json(of.map(({ state, head }) => ({ state, head: { sha: head } })))
    }
    if (what === 'commits') {
      const commit = [...main, ...others].find(one => one.startsWith(rest))
      return commit
        ? Response.json({ sha: commit, commit: { message: `Commit ${commit[0]}\n\nmore`, author: { name: 'Ada', date: '2026-12-01T10:00:00Z' } } })
        : missing
    }
    const [base = '', head] = rest.split('...')
    if (what !== 'compare' || head !== 'main') return missing
    if (main.includes(base)) return Response.json({ status: base === main.at(-1) ? 'identical' : 'ahead' })
    return others.includes(base) ? Response.json({ status: 'diverged' }) : missing
  }
  return { fetch, asked, repos }
}

/** Marks `repos`, and `packs` at their newest commit, in a runner's config folder. */
export const marks = (dir: string, repos: FakeRepo[], packs: FakeRepo[] = []) => {
  const mark = ({ id, owner, repo }: FakeRepo) => ({ id, owner, repo, at: '2026-12-16T10:00:00.000Z' })
  return writeTrustedFile(dir, { version: 1, repos: repos.map(mark), packs: packs.map(one => ({ ...mark(one), commit: one.main!.at(-1)! })) } satisfies Trusted)
}
