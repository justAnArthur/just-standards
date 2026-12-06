import { Button } from '@justanarthur/modo-ui/components/actions/button'
import { EmptyState } from '@justanarthur/modo-ui/components/feedback/empty-state'
import { headers } from 'next/headers'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { currentUser, githubToken } from '../../../src/auth/index.ts'
import { businessesOf, type Role, reposOf, roleIn, staleInstallations, syncInstallation, syncMemberships } from '../../../src/businesses/index.ts'
import { db, schema } from '../../../src/db/index.ts'
import { github, installUrl } from '../../../src/github/index.ts'
import { pickReposAction } from '../../actions.ts'

export const dynamic = 'force-dynamic'

/** An installation's repos are read again from GitHub when the last read is older than this (webhooks may be lost). */
const REFRESH_MS = 60 * 60_000

/**
 * Step 2: pick repos. GitHub sends people here after installing the App (`installation_id`). Every installation the
 * user's GitHub token reaches becomes (or joins them to) a business; its repos are listed to tick.
 */
export default async function PickRepos({ searchParams }: { searchParams: Promise<{ installation_id?: string }> }) {
  const requestHeaders = await headers()
  const user = await currentUser(requestHeaders)
  if (!user) redirect('/')
  const database = await db()
  const token = await githubToken(requestHeaders)
  const api = github()
  const fresh = Number((await searchParams).installation_id) || undefined
  const problems: string[] = []
  if (token && user.githubId) {
    const reachable = await api.userInstallations(token)
    const known = new Set((await database.select({ id: schema.githubInstallation.id }).from(schema.githubInstallation)).map(row => row.id))
    const stale = new Set(await staleInstallations(database, [...known], new Date(Date.now() - REFRESH_MS)))
    const roles = new Map<number, Role>()
    for (const installation of reachable) {
      const name = installation.account.login
      try {
        if (!known.has(installation.id) || stale.has(installation.id) || installation.id === fresh) await syncInstallation(database, api, installation.id)
        if (installation.suspended_at) {
          problems.push(`The App is suspended on ${name}.`)
          continue
        }
        const role = await roleIn(api, token, user.githubId, installation)
        if (role) roles.set(installation.id, role)
      } catch (error) {
        console.error(`syncing installation ${installation.id} (${name})`, error)
        problems.push(`Couldn't read ${name} from GitHub just now; its repos may be out of date.`)
      }
    }
    await syncMemberships(database, user.id, roles)
  }
  const businesses = await businessesOf(database, user.id)
  const install = installUrl()
  return (
    <main className="mx-auto max-w-3xl p-6 flex flex-col gap-8">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Pick repos</h1>
        <Link href="/dashboard" className="text-sm underline">
          Dashboard
        </Link>
      </header>
      {!token && <p role="alert">Sign in with GitHub to see the accounts and orgs the App is installed on.</p>}
      {problems.map(problem => (
        <p key={problem} role="alert">
          {problem}
        </p>
      ))}
      {businesses.length === 0 && (
        <EmptyState
          title="The App isn't installed anywhere you can reach"
          description="Install it on your account or an organization, and choose which repos it may read."
          actions={install && <a href={install}>Install the GitHub App</a>}
        />
      )}
      {await Promise.all(
        businesses.map(async business => {
          const repos = await reposOf(database, business.id)
          return (
            <section key={business.id} className="flex flex-col gap-3" aria-labelledby={`b-${business.slug}`}>
              <h2 id={`b-${business.slug}`} className="text-lg font-semibold">
                {business.name} <span className="text-muted-foreground text-sm">@{business.account}</span>
              </h2>
              <form action={pickReposAction.bind(null, business.slug)} className="flex flex-col gap-2">
                {repos.length === 0 && <p className="text-muted-foreground">The installation grants no repos.</p>}
                {repos.map(repo => (
                  <label key={repo.id} className="flex items-center gap-2">
                    <input type="checkbox" name="repo" value={repo.id} defaultChecked={repo.picked} />
                    <span>{repo.fullName}</span>
                    {repo.private && <span className="text-xs text-muted-foreground">private</span>}
                    {repo.archived && <span className="text-xs text-muted-foreground">archived</span>}
                  </label>
                ))}
                <div>
                  <Button type="submit">Save {business.name}'s repos</Button>
                </div>
              </form>
            </section>
          )
        }),
      )}
      {install && businesses.length > 0 && (
        <p className="text-sm">
          <a href={install} className="underline">
            Install the App on another account or org
          </a>
        </p>
      )}
    </main>
  )
}
