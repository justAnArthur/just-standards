import { headers } from 'next/headers'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { githubToken } from '../../../../src/auth/index.ts'
import {
  adoptionOf,
  assetsOf,
  businessFor,
  CONTEXT_MAX,
  defaultWorkerOf,
  NotAllowed,
  sourcesOf,
  teamOf,
  today,
  trustableSources,
} from '../../../../src/businesses/index.ts'
import { github } from '../../../../src/github/index.ts'
import { failStale } from '../../../../src/execution/index.ts'
import { machinesOf, workersOf } from '../../../../src/machines/index.ts'
import { gridOf } from '../../../../src/results/index.ts'
import { plural, signedInPage } from '../../../_ui/session.ts'
import { Shell } from '../../../_ui/shell.tsx'
import {
  inviteAction,
  liftWaiverAction,
  removeInviteAction,
  removeMemberAction,
  setCanApproveAction,
  renameAction,
  setAssetOwnerAction,
  setContextAction,
  setDefaultWorkerAction,
  setNightlyAction,
} from '../../../actions.ts'
import { businessForms } from '../business-forms.tsx'
import { ContextForm, RenameForm } from '../forms.tsx'
import { BusinessTabs } from '../tabs.tsx'
import { AssetOwners, DefaultWorker, NightlySwitch, TeamPanel } from './team.tsx'
import { WaiverList } from './waivers.tsx'

export const dynamic = 'force-dynamic'

function Section({ id, title, lead, children }: { id: string; title: string; lead?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 border-border border-t pt-5">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="m-0 text-title text-foreground">
          {title}
        </h2>
        {lead && <p className="m-0 text-body text-muted-foreground">{lead}</p>}
      </div>
      {children}
    </section>
  )
}

/** A business's settings: its name and context, the worker that fixes for it, its standards, assets and waivers. */
export default async function SettingsPage({ params }: { params: Promise<{ business: string }> }) {
  const { user, database, businesses, nav } = await signedInPage()
  const { business: slug } = await params
  const business = await businessFor(database, user.id, slug).catch(error => {
    if (error instanceof NotAllowed) notFound()
    throw error
  })
  await failStale(database, business.id)
  const [assets, sources, standards] = await Promise.all([assetsOf(database, business.id), sourcesOf(database, business.id), adoptionOf(database, business.id)])
  const grid = await gridOf(database, business, standards.grid)
  const team = await teamOf(database, business.id)
  const workers = (
    await Promise.all(
      (await machinesOf(database, user.id)).map(async machine =>
        (await workersOf(database, machine.id)).map(preset => ({ value: `${machine.id}:${preset.id}`, label: `${preset.label} on ${machine.name}` })),
      ),
    )
  ).flat()
  const owner = business.role === 'owner'
  const trustable = await trustableSources(github(), business.role, sources, async () => githubToken(await headers()))
  const { forms } = businessForms({ slug, business, assets, sources, standards, grid, trustable })
  const account = businesses.find(row => row.slug === slug)?.account ?? slug
  const titles = new Map(standards.catalog.flatMap(({ pack }) => pack.entries.map(item => [item.key, item.title] as const)))
  const repos = assets.filter(asset => asset.kind === 'repo')
  const now = today()
  return (
    <Shell
      login={user.login}
      businesses={nav}
      crumbs={[{ label: 'Businesses', href: '/dashboard' }, { label: business.name, href: `/b/${slug}` }, { label: 'Settings' }]}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-5 px-4 py-5 sm:px-6">
        <h1 className="m-0 text-display text-foreground">{business.name}</h1>
        <BusinessTabs slug={slug} current="settings" />
        <div className="flex w-full max-w-3xl flex-col gap-6">
          <Section id="general" title="General" lead={`@${account} on GitHub; the address stays /b/${slug}.`}>
            <RenameForm name={business.name} action={renameAction.bind(null, slug)} />
            <ContextForm context={business.contextMd} max={CONTEXT_MAX} action={setContextAction.bind(null, slug)} />
          </Section>
          <Section id="team" title="Team" lead="Who works on this business: the GitHub org's members, and people an owner invited.">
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
            <h3 className="m-0 text-body weight-medium text-foreground">Who owns what</h3>
            <AssetOwners
              assets={assets.map(asset => ({
                id: asset.id,
                name: asset.name,
                kind: asset.kind,
                ownerId: asset.ownerId,
                set: setAssetOwnerAction.bind(null, slug, asset.id),
              }))}
              members={team.members.map(member => ({ userId: member.userId, name: member.name }))}
            />
          </Section>
          <Section id="nightly" title="Nightly checks">
            <NightlySwitch on={business.nightly} set={setNightlyAction.bind(null, slug)} />
          </Section>
          <Section
            id="worker"
            title="Your default worker"
            lead="The preset, on one of your machines, that fixes a failing cell when you don't pick one. Each member picks their own."
          >
            <DefaultWorker
              value={(await defaultWorkerOf(database, user.id, business.id)) ?? ''}
              options={workers}
              set={setDefaultWorkerAction.bind(null, slug)}
            />
          </Section>
          <Section id="standards" title="Standards" lead="Pack sources, and the packs every asset follows unless it says otherwise.">
            {forms.standards()}
          </Section>
          <Section id="assets" title="Assets" lead="Each repo with its websites, and the standards each asset follows.">
            {forms.assets}
            <p className="m-0 text-caption text-muted-foreground">
              {plural(repos.length, 'repo')} from @{account}.{' '}
              <Link href={`/onboarding/repos#${slug}`} className="text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
                Pick repos
              </Link>
            </p>
          </Section>
          <Section id="waivers" title="Waivers" lead="Cells set aside on purpose: not checked until their end date.">
            <WaiverList
              waivers={standards.waivers.map(waiver => ({
                id: waiver.id,
                item: waiver.item,
                itemTitle: titles.get(waiver.item) ?? waiver.item,
                asset: waiver.assetSlug ?? 'every asset',
                reason: waiver.reason,
                until: waiver.until,
                expired: Boolean(waiver.until && waiver.until < now),
                by: waiver.createdBy,
                lift: liftWaiverAction.bind(null, slug, waiver.assetId, waiver.item),
              }))}
            />
          </Section>
        </div>
      </div>
    </Shell>
  )
}
