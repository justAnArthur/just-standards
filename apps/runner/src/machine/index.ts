// What the machine reports: its Claude Code profiles and its git checkouts. Reads only names and a few JSON fields;
// tokens and file contents never leave this module.
import { readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { Checkout, Profile } from '../api/index.ts'
import { tildify } from '../env/index.ts'

/** Claude Code config dirs in home: `~/.claude` (label `default`) and every `~/.claude-<label>`. */
export async function profiles(home: string): Promise<Profile[]> {
  const entries = await readdir(home, { withFileTypes: true }).catch(() => [])
  const found: Profile[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const label = entry.name === '.claude' ? 'default' : entry.name.startsWith('.claude-') ? entry.name.slice('.claude-'.length) : undefined
    if (!label) continue
    const dir = join(home, entry.name)
    // Claude Code keeps .claude.json inside a CLAUDE_CONFIG_DIR, but next to the default ~/.claude.
    const account = (await oauthAccount(join(dir, '.claude.json'))) ?? (label === 'default' ? await oauthAccount(join(home, '.claude.json')) : undefined)
    const signedIn = account !== undefined || (await exists(join(dir, '.credentials.json')))
    found.push({ configDir: tildify(dir, home), label, signedIn, ...(account?.email ? { account: account.email } : {}) })
  }
  return found.sort((a, b) => (a.label === 'default' ? -1 : b.label === 'default' ? 1 : a.label.localeCompare(b.label)))
}

/** The `oauthAccount` of a .claude.json, when there is one; only its email is kept. */
async function oauthAccount(path: string): Promise<{ email?: string } | undefined> {
  const json = await readJsonObject(path)
  const account = json?.oauthAccount
  if (!account || typeof account !== 'object') return undefined
  const email = (account as Record<string, unknown>).emailAddress
  return typeof email === 'string' && email.includes('@') ? { email } : {}
}

const maxDepth = 3

/** Git checkouts under the roots (a dir with `.git`, up to three levels below a root) whose origin is on github.com. */
export async function checkouts(roots: string[], home: string): Promise<Checkout[]> {
  const found = new Map<string, Checkout>()
  async function walk(dir: string, depth: number): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    if (entries.some(entry => entry.name === '.git')) {
      const repo = githubRepo(await originUrl(join(dir, '.git')))
      if (repo) found.set(dir, { repo, path: tildify(dir, home) })
      return // a checkout's own folders (and any nested repos) aren't searched
    }
    if (depth >= maxDepth) return
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue
      await walk(join(dir, entry.name), depth + 1)
    }
  }
  for (const root of roots) await walk(root, 0)
  return [...found.values()].sort((a, b) => a.path.localeCompare(b.path))
}

/** The `origin` URL from a checkout's git config; `.git` may be a file pointing elsewhere (worktrees, submodules). */
async function originUrl(dotGit: string): Promise<string | undefined> {
  let gitDir = dotGit
  if (!(await isDirectory(dotGit))) {
    const pointer = (await readFile(dotGit, 'utf8').catch(() => '')).match(/^gitdir:\s*(.+)$/m)?.[1]?.trim()
    if (!pointer) return undefined
    gitDir = resolve(dirname(dotGit), pointer)
    const common = (await readFile(join(gitDir, 'commondir'), 'utf8').catch(() => '')).trim()
    if (common) gitDir = resolve(gitDir, common)
  }
  const config = await readFile(join(gitDir, 'config'), 'utf8').catch(() => '')
  return remoteUrl(config, 'origin')
}

/** The `url` of `[remote "<name>"]` in a git config file. */
export function remoteUrl(config: string, name: string): string | undefined {
  let inSection = false
  for (const raw of config.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('[')) {
      inSection = line.replace(/\s+/g, ' ') === `[remote "${name}"]`
      continue
    }
    const url = inSection ? line.match(/^url\s*=\s*(.+)$/)?.[1] : undefined
    if (url) return url.trim().replace(/^"(.*)"$/, '$1')
  }
  return undefined
}

/** `owner/name` for a github.com remote (https, ssh or scp-style), undefined for anything else. */
export function githubRepo(url: string | undefined): string | undefined {
  if (!url) return undefined
  // `github-work` and the like: SSH host aliases for a second GitHub account, set up in ~/.ssh/config.
  const match = url.match(/^(?:(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com(?::\d+)?\/|[^@/]+@github(?:\.com|-[\w.-]+):)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i)
  return match ? `${match[1]}/${match[2]}` : undefined
}

async function readJsonObject(path: string): Promise<Record<string, unknown> | undefined> {
  try {
    const json: unknown = JSON.parse(await readFile(path, 'utf8'))
    return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  )
const isDirectory = (path: string) =>
  stat(path).then(
    s => s.isDirectory(),
    () => false,
  )
