// The forms a business is set up and edited with, built once for the setup steps and the settings page: its assets
// (its repo and websites, and the standards each follows), the packs it follows, and its context. The account's own
// forms, its pack sources and default packs, are built here too, for the account's settings and a first setup.
import { type adoptionOf, type assetsOf, CONTEXT_MAX, type sourcesOf } from '../../../../src/businesses/index.ts'
import type { CliPack } from '../../../../src/grid/index.ts'
import type { Grid } from '../../../../src/results/index.ts'
import {
  addPackSourceAction,
  addWebsiteAction,
  clearCheckBypassAction,
  refreshPackSourceAction,
  removePackSourceAction,
  removeWebsiteAction,
  setAppFolderAction,
  setAssetStandardsAction,
  setBusinessPacksAction,
  setCheckBypassAction,
  setContextAction,
  setPacksAction,
  setSourceTrustedAction,
  setWebsiteUrlAction,
} from '../../actions.ts'
import { AddWebsite, AppFolderForm, BypassSecretForm, ContextForm, WebsiteRow } from './forms.tsx'
import { AssetStandards, DefaultsForm, SourcesPanel } from './standards.tsx'
import { groupsFor, type PackGroup, packGroups } from './standards-view.ts'

type Standards = Awaited<ReturnType<typeof adoptionOf>>

interface BusinessFormsInput {
  slug: string
  business: { id: string; name: string; contextMd: string }
  assets: Awaited<ReturnType<typeof assetsOf>>
  standards: Standards
  grid: Grid
  /** Each website's firewall bypass secret too: on the settings page, not in the setup steps. */
  /** `manage`: whether the user may set them (`mayManageBypass`: an owner, or an admin of the business's repo). */
  secrets?: { manage: boolean }
}

export function businessForms({ slug, business, assets, standards, grid, secrets }: BusinessFormsInput) {
  const { catalog, defaults: followed, overrides } = standards
  const repos = assets.filter(asset => asset.kind === 'repo')
  const websites = assets.filter(asset => asset.kind === 'website')
  const sites = new Set(websites.map(asset => asset.url))
  const groups = packGroups(catalog)
  const items = catalog.filter(({ pack }) => followed.includes(pack.id)).reduce((sum, { pack }) => sum + pack.entries.length, 0)
  const switchesBy = new Map<string, Record<string, boolean>>()
  for (const row of overrides) switchesBy.set(row.assetId, { ...switchesBy.get(row.assetId), [row.key]: row.on })
  const cellsBy = new Map<string, Record<string, string>>()
  for (const cell of grid.cells)
    if (cell.state !== 'unchecked' && cell.state !== 'waived') cellsBy.set(cell.asset, { ...cellsBy.get(cell.asset), [cell.item]: cell.state })
  const changedAssets = new Set(overrides.map(row => row.assetId)).size

  const standardsFor = (asset: (typeof assets)[number]) => (
    <AssetStandards
      name={asset.name}
      groups={groupsFor(groups, asset.kind)}
      defaults={followed}
      overrides={switchesBy.get(asset.id) ?? {}}
      cells={cellsBy.get(asset.slug) ?? {}}
      action={setAssetStandardsAction.bind(null, slug, asset.id)}
    />
  )
  const homepages = repos.flatMap(repo => (repo.url && !sites.has(repo.url) ? [repo.url] : []))
  const forms = {
    /** The packs this business follows: its account's, with some switched on or off for it. */
    packs: (submitLabel?: string) => (
      <div className="flex flex-col gap-3">
        <p className="m-0 text-caption text-muted-foreground">
          Its account’s packs unless you switch some here; a pack the account adopts later reaches it too, unless switched off here.
        </p>
        <DefaultsForm groups={groups} defaults={followed} action={setBusinessPacksAction.bind(null, slug)} submitLabel={submitLabel} />
      </div>
    ),
    assets: (
      <div className="flex flex-col gap-4">
        {repos.map(repo => (
          <section key={repo.id} aria-label={repo.name} className="flex flex-col gap-3 rounded-xl border border-border p-3">
            <header className="flex flex-wrap items-baseline gap-2">
              <h3 className="m-0 text-subtitle text-foreground">{repo.name}</h3>
              <span className="text-caption text-muted-foreground">{repo.repo}</span>
            </header>
            <AppFolderForm repo={repo.slug} appDir={repo.appDir ?? ''} save={setAppFolderAction.bind(null, slug, repo.id)} />
            {standardsFor(repo)}
          </section>
        ))}
        <section aria-label={`Websites of ${business.name}`} className="flex flex-col gap-3 rounded-xl border border-border p-3">
          <h3 className="m-0 text-subtitle text-foreground">Websites</h3>
          {websites.length > 0 && (
            <ul aria-label={`Websites of ${business.name}`} className="m-0 flex list-none flex-col gap-3 p-0">
              {websites.map(site => (
                <li key={site.id} className="flex flex-col gap-2">
                  <WebsiteRow
                    site={{
                      id: site.id,
                      url: site.url ?? '',
                      name: site.name,
                      bypassSet: site.checkBypassSet,
                      save: setWebsiteUrlAction.bind(null, slug, site.id),
                      remove: removeWebsiteAction.bind(null, slug, site.id),
                    }}
                  />
                  {secrets && (
                    <BypassSecretForm
                      site={site.name}
                      set={site.checkBypassSet}
                      manage={secrets.manage}
                      save={setCheckBypassAction.bind(null, slug, site.id)}
                      clear={clearCheckBypassAction.bind(null, slug, site.id)}
                    />
                  )}
                  {standardsFor(site)}
                </li>
              ))}
            </ul>
          )}
          <AddWebsite
            add={addWebsiteAction.bind(null, slug)}
            suggested={homepages}
            label={websites.length ? `Another website of ${business.name}` : `Website of ${business.name}`}
          />
        </section>
      </div>
    ),
    context: <ContextForm context={business.contextMd} max={CONTEXT_MAX} action={setContextAction.bind(null, slug)} />,
  }
  return { forms, items, changedAssets }
}

interface AccountFormsInput {
  account: string
  sources: Awaited<ReturnType<typeof sourcesOf>>
  catalog: Standards['catalog']
  /** The packs the account adopted: every business follows them unless it switches some. */
  packs: string[]
  /** The sources the user may trust (trustableSources): every one for an owner, those whose repo they admin for a member. */
  trustable: Set<string>
}

/** The account's pack sources, and the packs its businesses follow by default. */
export function accountForms({ account, sources, catalog, packs, trustable }: AccountFormsInput) {
  const groups: PackGroup[] = packGroups(catalog)
  const builtin = catalog.filter(entry => !entry.source)
  return {
    sources: (
      <SourcesPanel
        builtin={{ packs: builtin.length, items: builtin.reduce((sum, { pack }) => sum + pack.entries.length, 0) }}
        sources={sources.map(source => ({
          id: source.id,
          repo: source.repo,
          sha: source.sha,
          private: source.private,
          trusted: source.trusted,
          packs: (source.packs as CliPack[]).length,
          items: (source.packs as CliPack[]).reduce((sum, pack) => sum + pack.items.length, 0),
          readAt: source.readAt.toISOString(),
          refresh: refreshPackSourceAction.bind(null, account, source.id),
          remove: removePackSourceAction.bind(null, account, source.id),
          // Only an owner, or an admin of the source's repo, may trust it: anyone else sees the switch, off to them.
          trust: trustable.has(source.id) ? setSourceTrustedAction.bind(null, account, source.id) : undefined,
        }))}
        add={addPackSourceAction.bind(null, account)}
      />
    ),
    packs: (submitLabel?: string) => <DefaultsForm groups={groups} defaults={packs} action={setPacksAction.bind(null, account)} submitLabel={submitLabel} />,
  }
}
