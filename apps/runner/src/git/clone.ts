// The runner's own copy of a marked repo, from GitHub's address, for fixes. Your checkouts are never fetched into or worked in: a
// folder's own git settings can name programs and other addresses, and any folder can claim to be a repo in them.
import { lstat, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { withSettings } from 'just-standards/sdk/exec'
import { privateFolder, readText } from '../machine/index.ts'
import type { Known } from '../trust/index.ts'
import { type Git, quietArgs } from './inFolder.ts'

/** Where it is: by GitHub's number of the repo, so a rename finds it and another repo under its name doesn't. */
export const cloneOf = (dataDir: string, repo: Pick<Known, 'id'>) => join(dataDir, 'repos', String(repo.id))

/** git's configuration for one command, through the environment (its command scope): after the settings the runner's own already has. */
const commandScope = (added: [string, string][]) => withSettings({ GIT_CONFIG_COUNT: process.env.GIT_CONFIG_COUNT ?? '0' }, added)

const tokenHeader = (token: string | undefined): [string, string][] =>
  token ? [['http.https://github.com/.extraheader', `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`]] : []

/** The token as github.com's authorization header, in no argument and no file. */
export const gitAuthEnv = (token: string | undefined): Record<string, string> => (token ? commandScope(tokenHeader(token)) : {})

/**
 * git signs in to GitHub with your gh sign-in, whatever your own helpers say (the empty one drops them), and with `token` where
 * there is one. Not in a copy's config, which the engine's git rule would refuse.
 */
export const ghSignInEnv = (token?: string): Record<string, string> =>
  commandScope([['credential.https://github.com.helper', ''], ['credential.https://github.com.helper', '!gh auth git-credential'], ...tokenHeader(token)])

/** The name and email a checkout of yours commits with, read as text: git isn't run in it. */
export async function committer(checkout: string): Promise<{ name?: string; email?: string }> {
  const dotGit = join(checkout, '.git')
  // empty for a folder
  const pointer = (await readText(dotGit)).match(/^gitdir:\s*(.+)$/m)?.[1]?.trim()
  const common = pointer ? resolve(checkout, pointer, '..', '..') : dotGit
  const config = await readText(join(common, 'config'))
  const user = config.match(/^\[user\][^[]*/m)?.[0] ?? ''
  const value = (key: string) => {
    const said = user.match(new RegExp(`^\\s*${key}\\s*=\\s*(.+?)\\s*$`, 'mi'))?.[1]?.replace(/^"(.*)"$/, '$1')
    return said && /^[^\p{Cc}"\\#;]+$/u.test(said) ? said : undefined
  }
  const [name, email] = [value('name'), value('email')]
  return { ...(name ? { name } : {}), ...(email ? { email } : {}) }
}

/** The clone's settings, whole: written before every use, whatever a run left in them. Pushes sign in as `ghSignInEnv` says. */
const settings = (repo: Pick<Known, 'repo'>, by: { name?: string; email?: string }) => `[core]
	repositoryformatversion = 0
	filemode = true
	bare = false
	logallrefupdates = true
[remote "origin"]
	url = https://github.com/${repo.repo}.git
	fetch = +refs/heads/*:refs/remotes/origin/*
${by.name || by.email ? `[user]\n${by.name ? `\tname = "${by.name}"\n` : ''}${by.email ? `\temail = "${by.email}"\n` : ''}` : ''}`

/**
 * Writes a copy's settings anew, and takes out its hooks: before git is used in it, as a run may have changed both, or had git take
 * them from somewhere else.
 */
export async function resetSettings(dir: string, repo: Pick<Known, 'repo'>, by: { name?: string; email?: string }) {
  const at = join(dir, '.git')
  if (!(await lstat(at)).isDirectory()) throw new Error(`${at} leads elsewhere, so git isn’t used there`)
  // a link in its place is replaced, not written through
  for (const name of ['config', 'config.worktree', 'commondir', 'hooks']) await rm(join(at, name), { recursive: true, force: true })
  await writeFile(join(at, 'config'), settings(repo, by))
}

/** git's own folder for a worktree that takes its settings from this copy, and from nowhere else; undefined for any other. */
export async function gitFolderOf(dir: string, worktree: string): Promise<string | undefined> {
  const its = (await readText(join(worktree, '.git'))).match(/^gitdir: (.+)\n?$/)?.[1]
  if (!its || dirname(await realpath(its).catch(() => '')) !== join(await realpath(dir), '.git', 'worktrees')) return undefined
  const common = join(its, 'commondir')
  return (await readText(common)).trim() === '../..' ? its : undefined
}

/**
 * The runner's copy of a repo, made or fetched now, and the commit its default branch is at. `token` reads it; it is in no file of
 * the copy. Throws when GitHub couldn't be reached or doesn't show it.
 */
export async function freshClone(dataDir: string, repo: Known, by: { name?: string; email?: string }, token: string | undefined, git: Git) {
  const dir = cloneOf(dataDir, repo)
  const ref = `refs/remotes/origin/${repo.defaultBranch}`
  const must = async (what: string, args: string[]) => {
    const done = await git(quietArgs(dir, ...args), ghSignInEnv(token))
    if (done.code !== 0) throw new Error(`couldn’t ${what} ${repo.repo}: ${done.stderr.trim() || `git exited with ${done.code}`}`)
    return done.stdout.trim()
  }
  const made = await stat(join(dir, '.git')).then(
    () => true,
    () => false,
  )
  if (!made) await rm(dir, { recursive: true, force: true })
  await privateFolder(dataDir, 'repos', String(repo.id))
  if (!made) {
    const started = await git(['init', '--quiet', '--template=', dir], {})
    if (started.code !== 0) throw new Error(`couldn’t make ${dir}: ${started.stderr.trim()}`)
  }
  await resetSettings(dir, repo, by)
  await must('fetch', ['fetch', '--quiet', '--prune', 'origin'])
  await must('read', ['symbolic-ref', 'refs/remotes/origin/HEAD', ref])
  return { dir, commit: await must('read', ['rev-parse', ref]) }
}
