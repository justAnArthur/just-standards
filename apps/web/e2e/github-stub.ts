// `bun e2e/github-stub.ts <port>`: the slice of GitHub's API the app calls. Each user token reaches the orgs that
// installed the App on three repos: `gho_stub` reaches utegsk, `gho_<name>` reaches `<name>` (a test's own org, so
// tests don't share an account), `gho_<a>+<b>` reaches both. Installation tokens are `ghs_<installation id>`. One public pack source,
// stubpacks/standards-stub, serves a pack of two website items; a user token ending in `-repoadmin` is an admin of it.
import { createHash } from 'node:crypto'

const port = Number(process.argv[2] ?? 3108)

/** A user's GitHub id, as the test sign-in gives it (src/auth/test-sign-in.ts): invites match on it. */
const userId = (login: string) => 9_000_000_000_000 + parseInt(createHash('sha256').update(login.toLowerCase()).digest('hex').slice(0, 10), 16)

interface Org {
  installation: { id: number; account: { id: number; login: string; type: 'Organization' }; suspended_at: null }
  repos: { id: number; full_name: string; private: boolean; archived: boolean; default_branch: string; homepage: string | null }[]
}

const orgs = new Map<number, Org>()
const ids = new Map<string, number>([['utegsk', 4242]])
/** The org a user token reaches, made the first time it is asked for. */
function orgOf(token: string): Org {
  const login = token === 'gho_stub' ? 'utegsk' : token.replace(/^gho_/, '')
  if (!ids.has(login)) ids.set(login, 5000 + ids.size)
  const id = ids.get(login)!
  const site = login === 'utegsk' ? 'uteg' : login
  if (!orgs.has(id))
    orgs.set(id, {
      installation: { id, account: { id: id * 10, login, type: 'Organization' }, suspended_at: null },
      repos: [
        { id: id * 10 + 1, full_name: `${login}/${site}-www`, private: false, archived: false, default_branch: 'main', homepage: `https://${site}.sk` },
        { id: id * 10 + 2, full_name: `${login}/${site}-api`, private: true, archived: false, default_branch: 'main', homepage: null },
        { id: id * 10 + 3, full_name: `${login}/${site}-old`, private: false, archived: true, default_branch: 'main', homepage: null },
      ],
    })
  return orgs.get(id)!
}

const page = <T>(url: URL, items: T[]) => (Number(url.searchParams.get('page') ?? 1) === 1 ? items : [])
const bearer = (request: Request) => (request.headers.get('authorization') ?? '').replace(/^(Bearer|token) /i, '')

const SOURCE = 'stubpacks/standards-stub'
const SHA = '5ca1ab1e0000000000000000000000000000beef'
const sourceFiles: Record<string, string> = {
  'packs/stub-web/pack.yml': 'id: stub-web\nversion: 1\ntitle: Stub web\ndescription: Two made-up website items from a pack source.\nitems: [hours, menu]\n',
  'packs/stub-web/items/hours/item.yml':
    'id: hours\nversion: 1\ntitle: Opening hours shown\nwhy: People look for them first.\napplies_to: [website]\ncategory: content\ncheck: { kind: http }\n',
  'packs/stub-web/items/menu/item.yml':
    'id: menu\nversion: 1\ntitle: Menu as text\nwhy: Search engines read text.\napplies_to: [website]\ncategory: seo\ncheck: { kind: http }\n',
  'packs/stub-web/items/menu/check.ts': 'export default {}\n',
}
const blobSha = (path: string) => Buffer.from(path).toString('hex')

/** The pack source's API: the repo (with the user's permissions on it, as GitHub gives them), its one commit, its files. */
function source(request: Request, url: URL): Response | undefined {
  const base = `/repos/${SOURCE}`
  if (url.pathname.toLowerCase() === base.toLowerCase()) {
    const token = bearer(request)
    const permissions = token.startsWith('gho_') ? { permissions: { admin: token.endsWith('-repoadmin'), push: false, pull: true } } : {}
    return Response.json({ id: 900, full_name: SOURCE, private: false, default_branch: 'main', ...permissions })
  }
  // the same repo by its id: who may trust it is asked this way
  if (url.pathname === '/repositories/900') {
    const token = bearer(request)
    const permissions = token.startsWith('gho_') ? { permissions: { admin: token.endsWith('-repoadmin'), push: false, pull: true } } : {}
    return Response.json({ id: 900, full_name: SOURCE, owner: { login: SOURCE.split('/')[0] }, private: false, default_branch: 'main', ...permissions })
  }
  if (url.pathname === `${base}/commits/main`) return Response.json({ sha: SHA })
  if (url.pathname === `${base}/git/trees/${SHA}`)
    return Response.json({ truncated: false, tree: Object.keys(sourceFiles).map(path => ({ path, type: 'blob', sha: blobSha(path) })) })
  const blob = url.pathname.match(new RegExp(`^${base}/git/blobs/([0-9a-f]+)$`))
  if (blob) {
    const path = Buffer.from(blob[1]!, 'hex').toString()
    if (sourceFiles[path]) return Response.json({ encoding: 'base64', content: Buffer.from(sourceFiles[path]).toString('base64') })
  }
  return undefined
}

/** Fix runs' pull requests: open at PR_HEAD until merged with that head. */
const PR_HEAD = 'feedface'.repeat(5)
const pulls = new Map<string, { head: string; merged: boolean; created: string }>()
async function pullRequests(request: Request, url: URL): Promise<Response | undefined> {
  const m = url.pathname.match(/^\/repos\/([\w.-]+\/[\w.-]+)\/pulls\/(\d+)(\/files|\/merge)?$/)
  const runs = url.pathname.match(/^\/repos\/[\w.-]+\/[\w.-]+\/commits\/[0-9a-f]+\/check-runs$/)
  if (runs) return Response.json({ total_count: 1, check_runs: [{ name: 'build', status: 'completed', conclusion: 'success' }] })
  if (request.method === 'DELETE' && /^\/repos\/[\w.-]+\/[\w.-]+\/git\/refs\/heads\//.test(url.pathname)) return new Response(null, { status: 204 })
  const repoOnly = url.pathname.match(/^\/repos\/([\w.-]+\/[\w.-]+)$/)
  if (repoOnly && repoOnly[1]!.toLowerCase() !== SOURCE.toLowerCase())
    return Response.json({ id: 1000, full_name: repoOnly[1], private: true, default_branch: 'main' })
  if (!m) return undefined
  const key = `${m[1]}#${m[2]}`
  // Opened when first asked about: during the run that reports it.
  const pr = pulls.get(key) ?? { head: PR_HEAD, merged: false, created: new Date().toISOString() }
  pulls.set(key, pr)
  if (m[3] === '/files') return Response.json([{ filename: 'app/layout.tsx', additions: 3, deletions: 1 }])
  if (m[3] === '/merge') {
    const { sha } = (await request.json()) as { sha?: string }
    if (sha !== pr.head) return Response.json({ message: 'Head branch was modified. Review and try the merge again.' }, { status: 409 })
    pr.merged = true
    return Response.json({ merged: true, sha: 'decade'.repeat(6) + 'beef', message: 'Pull Request successfully merged' })
  }
  return Response.json({
    number: Number(m[2]),
    html_url: `https://github.com/${m[1]}/pull/${m[2]}`,
    title: 'fix(seo): a title on every page',
    body: 'Sets the title in the root layout.',
    state: pr.merged ? 'closed' : 'open',
    draft: false,
    merged: pr.merged,
    mergeable: true,
    mergeable_state: 'clean',
    head: { sha: pr.head, ref: 'standards/fix', repo: { full_name: m[1] } },
    base: { ref: 'main' },
    additions: 3,
    deletions: 1,
    changed_files: 1,
    created_at: pr.created,
  })
}

Bun.serve({
  port,
  async fetch(request) {
    const url = new URL(request.url)
    const pull = await pullRequests(request, url)
    if (pull) return pull
    const fromSource = source(request, url)
    if (fromSource) return fromSource
    const user = url.pathname.match(/^\/users\/([A-Za-z0-9-]+)$/)
    if (user) return Response.json({ id: userId(user[1]!), login: user[1] })
    if (url.pathname === '/user/installations') {
      if (!bearer(request).startsWith('gho_')) return Response.json({ message: 'Bad credentials' }, { status: 401 })
      const reached = bearer(request)
        .replace(/^gho_/, '')
        .split('+')
        .map(name => orgOf(`gho_${name}`).installation)
      return Response.json({ total_count: reached.length, installations: page(url, reached) })
    }
    if (url.pathname.startsWith('/user/memberships/orgs/')) return Response.json({ state: 'active', role: 'admin' })
    const match = url.pathname.match(/^\/app\/installations\/(\d+)(\/access_tokens)?$/)
    const org = match && orgs.get(Number(match[1]))
    if (match && org)
      return match[2]
        ? Response.json({ token: `ghs_${org.installation.id}`, expires_at: new Date(Date.now() + 3_600_000).toISOString() })
        : Response.json(org.installation)
    if (url.pathname === '/installation/repositories') {
      const owner = orgs.get(Number(bearer(request).replace(/^ghs_/, '')))
      if (owner) return Response.json({ total_count: owner.repos.length, repositories: page(url, owner.repos) })
    }
    return Response.json({ message: 'Not Found' }, { status: 404 })
  },
})
console.log(`GitHub stub on ${port}`)
