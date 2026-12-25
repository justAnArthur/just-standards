import { type Context, get, type Outcome, resolve } from 'just-standards/sdk'
import { challenged, refusal, refusalAt } from 'just-standards/sdk/firewall'

/** Bytes read from each answer: enough for every signature, little for a soft 404 that answers the whole home page. */
const READ = 16_384

interface Probe {
  path: string
  /** what it gives away when served */
  leaks: string
  /** The answer looks like the real file, not a soft 404 page. */
  looks: (text: string, bytes: Uint8Array) => boolean
}

const notHtml = (text: string) => !/^\s*(<!doctype|<html|<head|<body|<\?xml)/i.test(text)
const envLines = (text: string) => notHtml(text) && /^\s*(export\s+)?[A-Z][A-Z0-9_]*\s*=/m.test(text)
const jsonObject = (text: string) => {
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
  } catch {
    return false
  }
}

const magic = (bytes: Uint8Array, ...head: number[]) => bytes.length >= head.length && head.every((byte, i) => bytes[i] === byte)
const zip = (_: string, bytes: Uint8Array) => magic(bytes, 0x50, 0x4b, 0x03, 0x04)
const gzip = (_: string, bytes: Uint8Array) => magic(bytes, 0x1f, 0x8b)
const sqlDump = (text: string) => notHtml(text) && /CREATE TABLE|INSERT INTO|-- MySQL dump|PostgreSQL database dump/i.test(text)
const ENV_COPIES = ['.env.bak', '.env.backup', '.env.old', '.env.save', '.env.dev', '.env.development', '.env.prod', '.env~']

export const PROBES: Probe[] = [
  { path: '/.git/HEAD', leaks: 'the git repository (source and history)', looks: text => /^(ref: refs\/|[0-9a-f]{40}\s*$)/.test(text.trim()) },
  { path: '/.git/config', leaks: 'the git repository (remotes, sometimes credentials)', looks: text => /^\s*\[(core|remote)/m.test(text) },
  { path: '/.git/index', leaks: 'the git repository (every file name)', looks: (_, bytes) => magic(bytes, 0x44, 0x49, 0x52, 0x43) },
  { path: '/.git/logs/HEAD', leaks: 'the git repository (history, author e-mails)', looks: text => /^[0-9a-f]{40} [0-9a-f]{40} /m.test(text) },
  {
    path: '/.svn/entries',
    leaks: 'the Subversion working copy',
    looks: text => notHtml(text) && /^\s*(\d+\s*\n+dir\s*$|<\?xml[^>]*>\s*<wc-entries)/m.test(text),
  },
  { path: '/.hg/hgrc', leaks: 'the Mercurial repository', looks: text => notHtml(text) && /^\s*\[(paths|ui)\]/m.test(text) },
  { path: '/.env', leaks: 'environment secrets', looks: envLines },
  ...ENV_COPIES.map(name => ({ path: `/${name}`, leaks: 'environment secrets (a copy of .env)', looks: envLines })),
  { path: '/.env.local', leaks: 'environment secrets', looks: envLines },
  { path: '/.env.production', leaks: 'environment secrets', looks: envLines },
  {
    path: '/.DS_Store',
    leaks: 'a folder listing',
    looks: (_, bytes) => bytes.length >= 8 && bytes[3] === 1 && new TextDecoder().decode(bytes.slice(4, 8)) === 'Bud1',
  },
  { path: '/wp-config.php.bak', leaks: 'database credentials', looks: text => notHtml(text) && /DB_(PASSWORD|USER|NAME)|define\s*\(/.test(text) },
  { path: '/wp-config.php~', leaks: 'database credentials', looks: text => notHtml(text) && /DB_(PASSWORD|USER|NAME)|define\s*\(/.test(text) },
  { path: '/server-status', leaks: "Apache's live request list", looks: text => /Apache Server Status|Server Version:/i.test(text) },
  { path: '/phpinfo.php', leaks: 'the PHP configuration', looks: text => /phpinfo\(\)|PHP Version \d/i.test(text) },
  { path: '/.vscode/settings.json', leaks: 'editor settings, sometimes paths and tokens', looks: text => notHtml(text) && jsonObject(text) },
  { path: '/.npmrc', leaks: 'registry tokens', looks: text => notHtml(text) && /_authToken|registry\s*=|always-auth/i.test(text) },
  { path: '/.htpasswd', leaks: 'password hashes', looks: text => notHtml(text) && /^[\w.-]+:(\$apr1\$|\$2[aby]\$|\{SHA\}|[./0-9A-Za-z]{13}$)/m.test(text) },
  { path: '/docker-compose.yml', leaks: 'the deployment, often with secrets', looks: text => notHtml(text) && /^services:\s*$/m.test(text) },
  {
    path: '/backup.sql',
    leaks: 'a database dump',
    looks: text => notHtml(text) && /CREATE TABLE|INSERT INTO|-- MySQL dump|PostgreSQL database dump/i.test(text),
  },
  { path: '/dump.sql', leaks: 'a database dump', looks: sqlDump },
  { path: '/db.sql', leaks: 'a database dump', looks: sqlDump },
  { path: '/database.sql', leaks: 'a database dump', looks: sqlDump },
  { path: '/backup.zip', leaks: 'a backup archive', looks: zip },
  { path: '/site.zip', leaks: 'a backup archive', looks: zip },
  { path: '/www.zip', leaks: 'a backup archive', looks: zip },
  { path: '/backup.tar.gz', leaks: 'a backup archive', looks: gzip },
  { path: '/.aws/credentials', leaks: 'cloud access keys', looks: text => notHtml(text) && /aws_access_key_id|aws_secret_access_key/i.test(text) },
  { path: '/id_rsa', leaks: 'a private SSH key', looks: text => /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text) },
  { path: '/.ssh/id_rsa', leaks: 'a private SSH key', looks: text => /-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text) },
]

/** The fixed probes, and backups named after the site's host (`acme.sk.zip`, `acme.sql`), as backup tools name them. */
export function probesFor(url: string): Probe[] {
  const host = new URL(url).hostname.replace(/^www\./, '')
  const name = host.split('.')[0] as string
  const named = [...new Set([host, name])].flatMap(base => [
    { path: `/${base}.zip`, leaks: 'a backup archive', looks: zip },
    { path: `/${base}.tar.gz`, leaks: 'a backup archive', looks: gzip },
    { path: `/${base}.sql`, leaks: 'a database dump', looks: sqlDump },
  ])
  return [...PROBES, ...named]
}

/** The first bytes of the body, without reading the rest. */
async function head(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let length = 0
  while (length < READ) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    length += value.length
  }
  await reader.cancel().catch(() => {})
  const bytes = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.length
  }
  return bytes.slice(0, READ)
}

type Answer = { path: string; status: number; exposed: boolean; refused?: boolean; forbidden?: boolean } | { path: string; error: string }

async function probe(base: string, { path, looks }: Probe): Promise<Answer> {
  try {
    const response = await get(resolve(path, base))
    // a refusal (a challenge can carry 200) is no sign the file isn't served
    const refused = refusal(response) !== undefined
    if (response.status !== 200 || refused) {
      await response.body?.cancel()
      // a plain 401 or 403 may be the server's rule for this path: `ownRule` tells it from a host that refuses everything
      const forbidden = (response.status === 401 || response.status === 403) && !challenged(response)
      return { path, status: response.status, exposed: false, refused, forbidden }
    }
    const bytes = await head(response)
    return { path, status: 200, exposed: looks(new TextDecoder().decode(bytes), bytes) }
  } catch (error) {
    return { path, error: (error as Error).message }
  }
}

/**
 * Whether the host answers a path that can't exist instead of refusing it too: then a plain 401 or 403 on a probed path is
 * that path's own answer (Apache denies dotfiles so). Asked after the probes, which a firewall may take for a scan.
 */
async function ownRule(base: string) {
  const url = resolve(`/standards-check-${crypto.randomUUID().slice(0, 8)}.txt`, base)
  try {
    const response = await get(url)
    await response.body?.cancel()
    return !(await refusalAt(response, url, base))
  } catch {
    return false
  }
}

/**
 * Files that must never be served: each answers something other than 200, or a 200 that isn't the file (a soft 404 page).
 * A path refused to the checker (a challenge, a rate limit, a 401 or 403 the host gives any path) isn't known either way:
 * with no file served elsewhere, the item couldn't measure it. The home page is asked first: a host that refuses it says
 * nothing about any file.
 * The probes go one at a time, so they don't arrive as a scanner's burst.
 */
export default async function exposedFiles({ asset }: Context): Promise<Outcome> {
  if (!asset.url) return { state: 'error', evidence: `asset ${asset.id} has no url` }
  try {
    // whether the host refuses the checker now: an answer from earlier in a scan doesn't say
    const control = await get(asset.url, { cache: 'no-store' })
    await control.body?.cancel()
    const blocked = refusal(control, true)
    if (blocked) return { state: 'error', reason: 'refused', evidence: blocked }
  } catch (error) {
    return { state: 'error', evidence: `${asset.url} did not respond (${(error as Error).message})` }
  }
  const probes = probesFor(asset.url)
  const answers: Answer[] = []
  for (const p of probes) answers.push(await probe(asset.url, p))
  const failed = answers.filter(answer => 'error' in answer)
  if (failed.length === answers.length) return { state: 'error', evidence: `${asset.url} did not respond (${(failed[0] as { error: string }).error})` }

  const exposed = answers.filter(answer => 'exposed' in answer && answer.exposed).map(answer => answer.path)
  if (exposed.length > 0) {
    const what = [...new Set(exposed.map(path => probes.find(p => p.path === path)?.leaks))].join('; ')
    return { state: 'fail', evidence: `served as the real file: ${exposed.join(', ')} (${what})` }
  }
  const own = answers.some(answer => 'forbidden' in answer && answer.forbidden) && (await ownRule(asset.url))
  const shut = answers.flatMap(answer => ('refused' in answer && answer.refused && !(own && answer.forbidden) ? [`${answer.path} (${answer.status})`] : []))
  if (shut.length > 0) {
    const denied = answers.filter(answer => own && 'forbidden' in answer && answer.forbidden).length
    return {
      state: 'error',
      reason: 'refused',
      evidence: `refused by the host, so whether they are served isn't known: ${shut.join(', ')} (${shut.length} of ${probes.length} paths)${denied ? `; ${denied} answered 401/403 as the path's own rule` : ''}; none of the others is served as the real file`,
    }
  }
  const soft = answers.filter(answer => 'status' in answer && answer.status === 200).length
  const statuses = [...new Set(answers.flatMap(answer => ('status' in answer && answer.status !== 200 ? [answer.status] : [])))].sort()
  const how = [statuses.length > 0 && `answered ${statuses.join('/')}`, soft > 0 && `${soft} answered 200 with a page that isn't the file`].filter(Boolean)
  const unanswered = failed.length > 0 ? `; ${failed.length} gave no answer` : ''
  return {
    state: 'pass',
    evidence: `none of ${probes.length} paths (${probes
      .slice(0, 4)
      .map(p => p.path)
      .join(', ')}…) is served: ${how.join(', ')}${unanswered}`,
  }
}
