import { headers } from 'next/headers'
import { githubToken } from '../../../../src/auth/index.ts'
import { type Role, reposOf, roleIn, staleInstallations, syncInstallation, syncMemberships } from '../../../../src/businesses/index.ts'
import { schema } from '../../../../src/db/index.ts'
import { github, installUrl } from '../../../../src/github/index.ts'
import { AccountSteps, BusinessStepsAhead, STEP, TITLE } from '../../_ui/journey.tsx'
import { RepoPicker } from '../../_ui/repo-picker.tsx'
import { signedInPage } from '../../_ui/session.ts'
import { Shell } from '../../_ui/shell.tsx'
import { Step, Steps } from '../../_ui/steps.tsx'
import { WaitingForGithub } from '../../_ui/waiting.tsx'
import { addWebsiteBusinessAction, pickReposAction } from '../../actions.ts'
import { AddWebsite } from '../../b/[business]/forms.tsx'

export const dynamic = 'force-dynamic'

/** An installation's repos are read again from GitHub when the last read is older than this (webhooks may be lost). */
const REFRESH_MS = 60 * 60_000

/**
 * Steps 2 and 3: GitHub sends people here after installing the App (`installation_id`, `setup_action`). Every
 * installation the user's GitHub token reaches becomes (or joins them to) an account; its repos are picked here, each
 * one a business. Back before GitHub has the installation, the page waits for it.
 */
export default async function PickRepos({ searchParams }: { searchParams: Promise<{ installation_id?: string; setup_action?: string }> }) {
  const session = await signedInPage()
  const { user, database } = session
  const requestHeaders = await headers()
  const params = await searchParams
  const token = await githubToken(requestHeaders)
  const api = github()
  const fresh = Number(params.installation_id) || undefined
  const problems: string[] = []
  const reached = new Set<number>()
  if (token && user.githubId) {
    const reachable = await api.userInstallations(token)
    const known = new Set((await database.select({ id: schema.githubInstallation.id }).from(schema.githubInstallation)).map(row => row.id))
    const stale = new Set(await staleInstallations(database, [...known], new Date(Date.now() - REFRESH_MS)))
    const roles = new Map<number, Role>()
    for (const installation of reachable) {
      reached.add(installation.id)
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
  // The sidebar's accounts are read before the sync above: read them again.
  const { accounts, nav } = await signedInPage()
  const install = installUrl()
  const requested = params.setup_action === 'request'
  const waiting = Boolean(token && fresh && !requested && !reached.has(fresh))
  const crumbs = [{ label: 'Businesses', href: '/dashboard' }, { label: 'Repos and accounts' }]
  const alerts = (
    <>
      {!token && (
        <p role="alert" className="rounded-box bg-destructive-wash px-3 py-2 text-body text-destructive-strong">
          GitHub didn't give this session a token. Sign out and in again to see the accounts the App is installed on.
        </p>
      )}
      {problems.map(problem => (
        <p key={problem} role="alert" className="rounded-box bg-status-warning/16 px-3 py-2 text-body text-foreground">
          {problem}
        </p>
      ))}
    </>
  )

  if (accounts.length === 0 || waiting || requested)
    return (
      <Shell login={user.login} businesses={nav} crumbs={crumbs}>
        <Steps
          title="Install the GitHub App"
          lead="Each account or organization it's installed on becomes an account here; each repo you pick in it, a business."
          alerts={alerts}
        >
          {waiting || requested ? (
            <>
              <Step number={STEP.signIn} title={TITLE.signIn} state="done" summary={`Signed in as @${user.login}`} />
              <Step number={STEP.install} title={TITLE.install} state="current">
                {requested ? (
                  <p role="status" className="text-body text-muted-foreground">
                    GitHub sent the request to the organization's owners. Once one of them approves it, the account shows up here.
                  </p>
                ) : (
                  <WaitingForGithub install={install} />
                )}
              </Step>
            </>
          ) : (
            <AccountSteps login={user.login} accounts={[]} install={install} />
          )}
          <BusinessStepsAhead />
        </Steps>
      </Shell>
    )

  return (
    <Shell login={user.login} businesses={nav} crumbs={crumbs}>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-12">
        <header className="flex flex-col gap-1">
          <p className="text-caption text-muted-foreground">
            Step {STEP.repos} of {STEP.run}
          </p>
          <h1 className="text-display text-foreground">{TITLE.repos}</h1>
          <p className="text-body text-muted-foreground">
            Each repo you pick is a business of its own, under its account; you add its websites next. A website with no repo can be a business too.
          </p>
        </header>
        {alerts}
        {await Promise.all(
          accounts.map(async account => (
            <div key={account.id} className="flex flex-col gap-3">
              <RepoPicker
                slug={account.slug}
                account={account.login}
                repos={(await reposOf(database, account.id)).map(repo => ({
                  id: repo.id,
                  fullName: repo.fullName,
                  private: repo.private,
                  archived: repo.archived,
                  picked: repo.picked,
                  ...(repo.business ? { business: repo.business } : {}),
                }))}
                manage={install}
                action={pickReposAction.bind(null, account.slug)}
              />
              <details className="px-1">
                <summary className="cursor-pointer text-caption text-muted-foreground">A website with no repo in @{account.login}</summary>
                <div className="pt-2">
                  <AddWebsite add={addWebsiteBusinessAction.bind(null, account.slug)} suggested={[]} label="Its URL, as a business of its own" />
                </div>
              </details>
            </div>
          )),
        )}
        {install && (
          <p className="text-caption text-muted-foreground">
            Another account or organization?{' '}
            <a href={install} className="text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
              Install the App there too
            </a>
            .
          </p>
        )}
      </div>
    </Shell>
  )
}
