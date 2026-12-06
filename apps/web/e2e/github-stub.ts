// `bun e2e/github-stub.ts <port>`: the slice of GitHub's API the app calls. Each user token reaches one org that
// installed the App on three repos: `gho_stub` reaches utegsk, `gho_<name>` reaches `<name>` (a test's own org, so
// tests don't share a business). Installation tokens are `ghs_<installation id>`. One public pack source,
// stubpacks/standards-stub, serves a pack of two website items.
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

/** The pack source's API: the repo, its one commit, its files. */
function source(url: URL): Response | undefined {
  const base = `/repos/${SOURCE}`
  if (url.pathname.toLowerCase() === base.toLowerCase()) return Response.json({ id: 900, full_name: SOURCE, private: false, default_branch: 'main' })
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

Bun.serve({
  port,
  fetch(request) {
    const url = new URL(request.url)
    const fromSource = source(url)
    if (fromSource) return fromSource
    const user = url.pathname.match(/^\/users\/([A-Za-z0-9-]+)$/)
    if (user) return Response.json({ id: userId(user[1]!), login: user[1] })
    if (url.pathname === '/user/installations') {
      if (!bearer(request).startsWith('gho_')) return Response.json({ message: 'Bad credentials' }, { status: 401 })
      const org = orgOf(bearer(request))
      return Response.json({ total_count: 1, installations: page(url, [org.installation]) })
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
