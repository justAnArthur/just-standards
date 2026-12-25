// For tests: a stand-in for GitHub's API, and a runner's folder with repos marked.
import { constants } from 'node:fs'
import { mkdir, open, readFile, writeFile, symlink } from 'node:fs/promises'
import { delimiter, dirname, join } from 'node:path'
import { setEnv } from 'just-standards/env'
import type { Fetch } from '../api/index.ts'
import { writeTrustedFile } from '../config/index.ts'
import type { Trusted } from '../trust/index.ts'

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

/** A named pipe at `path`: reading it waits for a writer that never comes. */
export function makePipe(path: string): string {
  if (Bun.spawnSync(['mkfifo', path]).exitCode !== 0) throw new Error(`couldn’t make the pipe ${path}`)
  return path
}

/** What `work` returns; throws when it is still waiting on the pipe, after letting it go so nothing hangs. */
export async function withoutWaiting<T>(pipe: string, work: Promise<T>): Promise<T> {
  const late = Symbol('late')
  const first = await Promise.race([work, Bun.sleep(2000).then(() => late)])
  if (first !== late) return first as T
  const writer = await open(pipe, constants.O_WRONLY | constants.O_NONBLOCK)
  await writer.close()
  await work
  throw new Error(`waited on the pipe ${pipe}`)
}

/**
 * A bare origin in `dir` with `files`, and `links` by where each leads, in one commit, and a git config of the test's own (GIT_CONFIG_GLOBAL, until `restore`)
 * in which `https://github.com/<repo>.git` leads to it and git-lfs is set up as `git lfs install` does.
 */
export async function localOrigin(dir: string, repo: string, files: Record<string, string>, links: Record<string, string> = {}) {
  const work = join(dir, 'work')
  const origin = join(dir, 'origin.git')
  const config = join(dir, 'gitconfig')
  const lfs = ['smudge = git-lfs smudge -- %f', 'process = git-lfs filter-process', 'clean = git-lfs clean -- %f', 'required = true']
  await mkdir(work, { recursive: true })
  await writeFile(
    config,
    `[credential]\n\thelper =\n[url "file://${origin}"]\n\tinsteadOf = https://github.com/${repo}.git\n[filter "lfs"]\n${lfs.map(line => `\t${line}\n`).join('')}`,
  )
  const git = (cwd: string, ...args: string[]) => {
    const settings = [
      'user.name=t',
      'user.email=t@example.com',
      'commit.gpgsign=false',
      'init.defaultBranch=main',
      'filter.lfs.clean=cat',
      'filter.lfs.smudge=cat',
      'filter.lfs.process=',
      'filter.lfs.required=false',
    ]
    const ran = Bun.spawnSync(['git', ...settings.flatMap(setting => ['-c', setting]), ...args], { cwd })
    if (ran.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${ran.stderr.toString()}`)
    return ran.stdout.toString().trim()
  }
  git(work, 'init', '-q')
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(work, name)), { recursive: true })
    await writeFile(join(work, name), text)
  }
  for (const [name, target] of Object.entries(links)) {
    await mkdir(dirname(join(work, name)), { recursive: true })
    await symlink(target, join(work, name))
  }
  git(work, 'add', '-A')
  git(work, 'commit', '-qm', 'first')
  git(dir, 'clone', '-q', '--bare', work, origin)
  return { head: git(work, 'rev-parse', 'HEAD'), restore: setEnv({ GIT_CONFIG_GLOBAL: config }) }
}

/** The files of a repo whose checkout would have git-lfs ask `address` for one of them. */
export const lfsFiles = (address: string) => ({
  '.gitattributes': '*.bin filter=lfs -text\n',
  '.lfsconfig': `[lfs]\n\turl = ${address}\n`,
  'a.bin': `version https://git-lfs.github.com/spec/v1\noid sha256:${'a'.repeat(64)}\nsize 6\n`,
})

/** A server on this machine that notes what reaches it. */
export function listener() {
  const requests: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: request => {
      requests.push(`${request.method} ${new URL(request.url).pathname}`)
      return new Response('', { status: 404 })
    },
  })
  return { url: `http://127.0.0.1:${server.port}/named`, requests, stop: () => server.stop(true) }
}

/**
 * A checkout of `acme/site` in `dir` with one LFS file, and a git-lfs that never ends: `add` is git's, after `git`, to
 * add a worktree there under `env`; `started` answers with the stand-in's process id once it runs.
 */
export async function hungLfs(dir: string) {
  const [copy, bin, pid, config] = [join(dir, 'lfs-copy'), join(dir, 'lfs-bin'), join(dir, 'lfs-pid'), join(dir, 'lfs-gitconfig')]
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'git-lfs'), `#!/bin/sh\necho $$ > ${pid}\nexec sleep 30\n`, { mode: 0o755 })
  await writeFile(config, '[credential]\n\thelper =\n[filter "lfs"]\n\tsmudge = cat\n')
  const env = { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1', PATH: `${bin}${delimiter}${process.env.PATH}` }
  const git = (...args: string[]) => {
    const settings = ['user.name=t', 'user.email=t@example.com', 'commit.gpgsign=false', 'filter.lfs.smudge=cat']
    const ran = Bun.spawnSync(['git', ...settings.flatMap(setting => ['-c', setting]), ...args], { env: { ...process.env, ...env } })
    if (ran.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${ran.stderr.toString()}`)
  }
  git('init', '-q', '-b', 'main', copy)
  git('-C', copy, 'remote', 'add', 'origin', 'https://github.com/acme/site.git')
  const { '.lfsconfig': _none, ...files } = lfsFiles('')
  for (const [name, text] of Object.entries(files)) await writeFile(join(copy, name), text)
  git('-C', copy, 'add', '-A')
  git('-C', copy, 'commit', '-qm', 'one')
  const started = async () => {
    for (;;) {
      const said = await readFile(pid, 'utf8').catch(() => '')
      if (said.endsWith('\n')) return Number(said)
      await Bun.sleep(20)
    }
  }
  return { env, add: ['-C', copy, 'worktree', 'add', '--detach', '--quiet', join(copy, 'wt'), 'HEAD'], started }
}
