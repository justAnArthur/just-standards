// `bun e2e/github-stub.ts <port>`: the slice of GitHub's API the app calls, with one org (utegsk) that installed the
// App on two repos. Any token works.
const port = Number(process.argv[2] ?? 3108)
const installation = { id: 4242, account: { id: 70, login: 'utegsk', type: 'Organization' }, suspended_at: null }
const repos = [
  { id: 1, full_name: 'utegsk/uteg-www', private: false, archived: false, default_branch: 'main', homepage: 'https://uteg.sk' },
  { id: 2, full_name: 'utegsk/uteg-api', private: true, archived: false, default_branch: 'main', homepage: null },
]

const page = <T>(url: URL, items: T[]) => (Number(url.searchParams.get('page') ?? 1) === 1 ? items : [])

Bun.serve({
  port,
  fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/user/installations') return Response.json({ total_count: 1, installations: page(url, [installation]) })
    if (url.pathname === '/user/memberships/orgs/utegsk') return Response.json({ state: 'active', role: 'admin' })
    if (url.pathname === `/app/installations/${installation.id}`) return Response.json(installation)
    if (url.pathname === `/app/installations/${installation.id}/access_tokens`)
      return Response.json({ token: 'ghs_stub', expires_at: new Date(Date.now() + 3_600_000).toISOString() })
    if (url.pathname === '/installation/repositories') return Response.json({ total_count: repos.length, repositories: page(url, repos) })
    return Response.json({ message: 'Not Found' }, { status: 404 })
  },
})
console.log(`GitHub stub on ${port}`)
