import { headers } from 'next/headers'
import Link from 'next/link'
import { githubToken } from '../../../../../src/auth/index.ts'
import { adoptionOf, assetsOf, CONTEXT_MAX, mayManageBypass, teamOf, today } from '../../../../../src/businesses/index.ts'
import { github } from '../../../../../src/github/index.ts'
import { failStale } from '../../../../../src/execution/index.ts'
import { gridOf } from '../../../../../src/results/index.ts'
import { LINK, Section } from '../../../_ui/section.tsx'
import { signedInPage } from '../../../_ui/session.ts'
import { Shell } from '../../../_ui/shell.tsx'
import { liftWaiverAction, renameAction, setAssetOwnerAction, setContextAction, setNightlyAction } from '../../../actions.ts'
import { businessForms } from '../business-forms.tsx'
import { ContextForm, RenameForm } from '../forms.tsx'
import { loadBusiness } from '../load.ts'
import { BusinessTabs } from '../tabs.tsx'
import { AssetOwners, NightlySwitch } from './team.tsx'
import { WaiverList } from './waivers.tsx'

export const dynamic = 'force-dynamic'

/**
 * A business's settings: its name and context, the packs it follows, its websites and each asset's standards, who
 * owns which asset, the nightly check and its waivers. Its account's settings hold the team and the pack sources.
 */
export default async function SettingsPage({ params }: { params: Promise<{ business: string }> }) {
  const { user, database, nav } = await signedInPage()
  const { business: slug } = await params
  const business = await loadBusiness(database, user.id, slug, 'settings')
  await failStale(database, business.id)
  const [assets, standards, team] = await Promise.all([
    assetsOf(database, business.id),
    adoptionOf(database, business.id),
    teamOf(database, business.accountId),
  ])
  const grid = await gridOf(database, business, standards.grid)
  // a GitHub hiccup leaves the form closed; the server still decides on save
  const manage = await mayManageBypass(database, github(), business, async () => githubToken(await headers())).catch(() => false)
  const { forms } = businessForms({ slug, business, assets, standards, grid, secrets: { manage } })
  const { account } = business
  const accountSettings = `/a/${account.slug}/settings`
  const titles = new Map(standards.catalog.flatMap(({ pack }) => pack.entries.map(item => [item.key, item.title] as const)))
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
          <Section
            id="general"
            title="General"
            lead={
              <>
                Under{' '}
                <Link href={accountSettings} className={LINK}>
                  @{account.login}
                </Link>
                , whose team and pack sources it shares; the address stays /b/{slug}.
              </>
            }
          >
            <RenameForm name={business.name} action={renameAction.bind(null, slug)} />
            <ContextForm context={business.contextMd} max={CONTEXT_MAX} action={setContextAction.bind(null, slug)} />
          </Section>
          <Section
            id="packs"
            title="Packs"
            lead={
              <>
                What it follows of{' '}
                <Link href={`${accountSettings}#packs`} className={LINK}>
                  the account’s packs
                </Link>
                , and of its pack sources.
              </>
            }
          >
            {forms.packs()}
          </Section>
          <Section id="assets" title="Assets" lead="Its repo and websites, each website’s firewall bypass secret, and the standards each one follows.">
            {forms.assets}
          </Section>
          <Section id="owners" title="Who owns what" lead="The member who answers for each asset: failing cells are theirs to see to.">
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
