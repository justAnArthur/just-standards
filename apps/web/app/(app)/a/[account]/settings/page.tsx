import { headers } from 'next/headers'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { githubToken } from '../../../../../src/auth/index.ts'
import { accountFor, catalogOf, defaultWorkerOf, NotAllowed, packsOf, sourcesOf, teamOf, trustableSources } from '../../../../../src/businesses/index.ts'
import { github, installUrl } from '../../../../../src/github/index.ts'
import { machinesOf, workersOf } from '../../../../../src/machines/index.ts'
import { LinkButton } from '../../../_ui/link-button.tsx'
import { LINK, Section } from '../../../_ui/section.tsx'
import { plural, signedInPage } from '../../../_ui/session.ts'
import { Shell } from '../../../_ui/shell.tsx'
import {
  addWebsiteBusinessAction,
  inviteAction,
  removeInviteAction,
  removeMemberAction,
  setCanApproveAction,
  setDefaultWorkerAction,
} from '../../../actions.ts'
import { accountForms } from '../../../b/[business]/business-forms.tsx'
import { AddWebsite } from '../../../b/[business]/forms.tsx'
import { DefaultWorker, TeamPanel } from '../../../b/[business]/settings/team.tsx'

export const dynamic = 'force-dynamic'

/**
 * An account's settings: its installation and businesses, the packs and pack sources every business of it follows,
 * its team, and the member's own default worker.
 */
export default async function AccountSettingsPage({ params }: { params: Promise<{ account: string }> }) {
  const { user, database, businesses, nav } = await signedInPage()
  const { account: slug } = await params
  const account = await accountFor(database, user.id, slug).catch(error => {
    if (error instanceof NotAllowed) notFound()
    throw error
  })
  const [sources, catalog, packs, team] = await Promise.all([
    sourcesOf(database, account.id),
    catalogOf(database, account.id),
    packsOf(database, account.id),
    teamOf(database, account.id),
  ])
  const trustable = await trustableSources(github(), account.role, sources, async () => githubToken(await headers()))
  const forms = accountForms({ account: slug, sources, catalog, packs, trustable })
  const workers = (
    await Promise.all(
      (await machinesOf(database, user.id)).map(async machine =>
        (await workersOf(database, machine.id)).map(preset => ({ value: `${machine.id}:${preset.id}`, label: `${preset.label} on ${machine.name}` })),
      ),
    )
  ).flat()
  const owner = account.role === 'owner'
  const own = businesses.filter(business => business.accountId === account.id)
  const install = installUrl()
  return (
    <Shell
      login={user.login}
      businesses={nav}
      crumbs={[
        { label: 'Businesses', href: '/dashboard' },
        { label: `@${account.login}`, href: `/dashboard?account=${encodeURIComponent(slug)}` },
        { label: 'Settings' },
      ]}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-5 px-4 py-5 sm:px-6">
        <header className="flex flex-col gap-1">
          <h1 className="m-0 text-display text-foreground">@{account.login}</h1>
          <p className="m-0 text-body text-muted-foreground">
            The {account.accountType === 'User' ? 'personal account' : 'organization'} the GitHub App is installed on: its team, and the packs its businesses
            follow.
          </p>
        </header>
        <div className="flex w-full max-w-3xl flex-col gap-6">
          <Section id="businesses" title="Businesses" lead={`${plural(own.length, 'business', 'businesses')}: one for each repo picked, with its websites.`}>
            {own.length > 0 && (
              <ul aria-label={`Businesses of @${account.login}`} className="m-0 flex list-none flex-col gap-1 p-0">
                {own.map(business => (
                  <li key={business.id} className="flex flex-wrap items-baseline gap-2">
                    <Link href={`/b/${business.slug}`} className={LINK}>
                      {business.name}
                    </Link>
                    <span className="text-caption text-muted-foreground">{plural(business.assets, 'asset')}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <LinkButton href={`/onboarding/repos#${slug}`} variant="tertiary" size="compact">
                Pick repos
              </LinkButton>
              {install && (
                <LinkButton href={install} external variant="ghost" size="compact" trailingIcon="arrow-right">
                  Change access on GitHub
                </LinkButton>
              )}
            </div>
            <AddWebsite add={addWebsiteBusinessAction.bind(null, slug)} suggested={[]} label="A website with no repo, as a business of its own" />
          </Section>
          <Section id="packs" title="Packs" lead="Every business of the account follows these, unless it switches some in its own settings.">
            {forms.sources}
            {forms.packs()}
          </Section>
          <Section id="team" title="Team" lead="Who works on the account’s businesses: the GitHub org’s members, and people an owner invited.">
            <TeamPanel
              members={team.members.map(member => ({
                ...member,
                ...(owner && member.source === 'invite' && member.userId !== user.id ? { remove: removeMemberAction.bind(null, slug, member.userId) } : {}),
                ...(owner && member.role !== 'owner' ? { setApprove: setCanApproveAction.bind(null, slug, member.userId) } : {}),
              }))}
              invites={team.invites.map(pending => ({
                id: pending.id,
                login: pending.login,
                role: pending.role,
                invitedBy: pending.invitedBy,
                ...(owner ? { takeBack: removeInviteAction.bind(null, slug, pending.id) } : {}),
              }))}
              {...(owner ? { invite: inviteAction.bind(null, slug) } : {})}
            />
          </Section>
          <Section
            id="worker"
            title="Your default worker"
            lead="The preset, on one of your machines, that fixes a failing cell when you don't pick one. Each member picks their own."
          >
            <DefaultWorker
              value={(await defaultWorkerOf(database, user.id, account.id)) ?? ''}
              options={workers}
              set={setDefaultWorkerAction.bind(null, slug)}
            />
          </Section>
        </div>
      </div>
    </Shell>
  )
}
