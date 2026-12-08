// The forms a business is set up and edited with, built once for the setup steps, the settings page and the panes:
// its pack sources and packs, its assets with their websites and standards, and its context.
import { type adoptionOf, type assetsOf, CONTEXT_MAX, type sourcesOf } from '../../../src/businesses/index.ts'
import type { CliPack } from '../../../src/grid/index.ts'
import type { Grid } from '../../../src/results/index.ts'
import {
  addPackSourceAction,
  addWebsiteAction,
  refreshPackSourceAction,
  removePackSourceAction,
  removeWebsiteAction,
  setAppFolderAction,
  setAssetStandardsAction,
  setContextAction,
  setPacksAction,
  setSourceTrustedAction,
  setWebsiteUrlAction,
} from '../../actions.ts'
import { AddWebsite, AppFolderForm, ContextForm, WebsiteRow } from './forms.tsx'
import { AssetStandards, DefaultsForm, SourcesPanel } from './standards.tsx'
import { groupsFor, packGroups } from './standards-view.ts'

interface BusinessFormsInput {
  slug: string
  business: { id: string; contextMd: string }
  assets: Awaited<ReturnType<typeof assetsOf>>
  sources: Awaited<ReturnType<typeof sourcesOf>>
  standards: Awaited<ReturnType<typeof adoptionOf>>
  grid: Grid
  /** The sources the user may trust (trustableSources): every one for an owner, those whose repo they admin for a member. */
  trustable: Set<string>
}

export function businessForms({ slug, business, assets, sources, standards, grid, trustable }: BusinessFormsInput) {
  const { catalog, defaults: adopted, overrides } = standards
  const repos = assets.filter(asset => asset.kind === 'repo')
  const websites = assets.filter(asset => asset.kind === 'website')
  const sites = new Set(websites.map(asset => asset.url))
  const groups = packGroups(catalog)
  const items = catalog.filter(({ pack }) => adopted.includes(pack.id)).reduce((sum, { pack }) => sum + pack.entries.length, 0)
  const builtin = catalog.filter(entry => !entry.source)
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
      defaults={adopted}
      overrides={switchesBy.get(asset.id) ?? {}}
      cells={cellsBy.get(asset.slug) ?? {}}
      action={setAssetStandardsAction.bind(null, slug, asset.id)}
    />
  )
  const siteRow = (site: (typeof assets)[number]) => (
    <li key={site.id} className="flex flex-col gap-2">
      <WebsiteRow
        site={{
          id: site.id,
          url: site.url ?? '',
          name: site.name,
          save: setWebsiteUrlAction.bind(null, slug, site.id),
          remove: removeWebsiteAction.bind(null, slug, site.id),
        }}
      />
      {standardsFor(site)}
    </li>
  )
  const orphans = websites.filter(site => !repos.some(repo => repo.id === site.parentId))
  const forms = {
    standards: (submitLabel?: string) => (
      <div className="flex flex-col gap-4">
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
            refresh: refreshPackSourceAction.bind(null, slug, source.id),
            remove: removePackSourceAction.bind(null, slug, source.id),
            // Only an owner, or an admin of the source's repo, may trust it: anyone else sees the switch, off to them.
            trust: trustable.has(source.id) ? setSourceTrustedAction.bind(null, slug, source.id) : undefined,
          }))}
          add={addPackSourceAction.bind(null, slug)}
        />
        <div className="flex flex-col gap-1">
          <h3 className="m-0 text-body weight-medium text-foreground">The business’s packs</h3>
          <p className="m-0 text-caption text-muted-foreground">Every asset follows these; switch a pack or an item for one asset in the next step.</p>
        </div>
        <DefaultsForm groups={groups} defaults={adopted} action={setPacksAction.bind(null, slug)} submitLabel={submitLabel} />
      </div>
    ),
    assets: (
      <div className="flex flex-col gap-4">
        {repos.map(repo => {
          const homepage = repo.url && !sites.has(repo.url) ? [repo.url] : []
          const own = websites.filter(site => site.parentId === repo.id)
          return (
            <section key={repo.id} aria-label={repo.name} className="flex flex-col gap-3 rounded-xl border border-border p-3">
              <header className="flex flex-wrap items-baseline gap-2">
                <h3 className="m-0 text-subtitle text-foreground">{repo.name}</h3>
                <span className="text-caption text-muted-foreground">{repo.repo}</span>
              </header>
              <AppFolderForm repo={repo.slug} appDir={repo.appDir ?? ''} save={setAppFolderAction.bind(null, slug, repo.id)} />
              {standardsFor(repo)}
              <div className="flex flex-col gap-2 border-border border-l-2 pl-3">
                <h4 className="m-0 text-caption weight-medium text-muted-foreground">Websites of {repo.name}</h4>
                {own.length > 0 && (
                  <ul aria-label={`Websites of ${repo.name}`} className="m-0 flex list-none flex-col gap-3 p-0">
                    {own.map(siteRow)}
                  </ul>
                )}
                <AddWebsite
                  add={addWebsiteAction.bind(null, slug, repo.id)}
                  suggested={homepage}
                  label={own.length ? `Another website of ${repo.name}` : `Website of ${repo.name}`}
                />
              </div>
            </section>
          )
        })}
        {orphans.length > 0 && (
          <section aria-label="Other websites" className="flex flex-col gap-3 rounded-xl border border-border p-3">
            <h3 className="m-0 text-subtitle text-foreground">Other websites</h3>
            <ul className="m-0 flex list-none flex-col gap-3 p-0">{orphans.map(siteRow)}</ul>
          </section>
        )}
      </div>
    ),
    context: <ContextForm context={business.contextMd} max={CONTEXT_MAX} action={setContextAction.bind(null, slug)} />,
  }
  return { forms, items, changedAssets }
}
