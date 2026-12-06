// `bun e2e/github-stub.ts <port>`: the slice of GitHub's API the app calls. Each user token reaches one org that
// installed the App on three repos: `gho_stub` reaches utegsk, `gho_<name>` reaches `<name>` (a test's own org, so
// tests don't share a business). Installation tokens are `ghs_<installation id>`.
const port = Number(process.argv[2] ?? 3108)

interface Org {
  installation: { id: number; account: { id: number; login: string; type: 'Organization' }; suspended_at: null }
  repos: { id: number; full_name: string; private: boolean; archived: boolean; default_branch: string; homepage: string | null }[]
}

const orgs = new Map<number, Org>()
/** The org a user token reaches, made the first time it is asked for. */
function orgOf(token: string): Org {
  const login = token === 'gho_stub' ? 'utegsk' : token.replace(/^gho_/, '')
  const id = login === 'utegsk' ? 4242 : 5000 + [...login].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 4000, 0)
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

Bun.serve({
  port,
  fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/user/installations') {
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
