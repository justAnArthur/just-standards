import { Button } from '@justanarthur/modo-ui/components/actions/button'
import { headers } from 'next/headers'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { currentUser } from '../../../src/auth/index.ts'
import { assetsOf, businessFor, NotAllowed, packsOf } from '../../../src/businesses/index.ts'
import { builtinPacks } from '../../../src/catalog/index.ts'
import { db } from '../../../src/db/index.ts'
import { failStale } from '../../../src/execution/index.ts'
import { gridOf } from '../../../src/results/index.ts'
import { addWebsiteAction, removeWebsiteAction, renameAction, runChecksAction, setPacksAction, setWebsiteUrlAction } from '../../actions.ts'
import { LiveGrid } from './live-grid.tsx'

export const dynamic = 'force-dynamic'

const input = 'border rounded px-2 py-1'

export default async function BusinessPage({ params }: { params: Promise<{ business: string }> }) {
  const user = await currentUser(await headers())
  if (!user) redirect('/')
  const { business: slug } = await params
  const database = await db()
  const business = await businessFor(database, user.id, slug).catch(error => {
    if (error instanceof NotAllowed) notFound()
    throw error
  })
  await failStale(database, business.id)
  const assets = await assetsOf(database, business.id)
  const adopted = await packsOf(database, business.id)
  const grid = await gridOf(database, business, adopted)
  const websites = assets.filter(asset => asset.kind === 'website')
  const sites = new Set(websites.map(asset => asset.url))
  const suggested = [...new Set(assets.flatMap(asset => (asset.kind === 'repo' && asset.url && !sites.has(asset.url) ? [asset.url] : [])))]
  const running = grid.run?.state === 'queued' || grid.run?.state === 'running'

  return (
    <main className="mx-auto max-w-6xl p-6 flex flex-col gap-8">
      <nav className="text-sm flex gap-4">
        <Link href="/dashboard" className="underline">
          Dashboard
        </Link>
        <Link href="/onboarding/repos" className="underline">
          Pick repos
        </Link>
      </nav>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-2xl font-semibold">{business.name}</h1>
        <form action={renameAction.bind(null, business.slug)} className="flex items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-sm text-muted-foreground">Name</span>
            <input name="name" defaultValue={business.name} required maxLength={100} className={input} />
          </label>
          <Button type="submit" variant="secondary">
            Rename
          </Button>
        </form>
      </header>

      <section className="flex flex-col gap-3" aria-labelledby="assets">
        <h2 id="assets" className="text-lg font-semibold">
          Assets
        </h2>
        <ul className="flex flex-col gap-1">
          {assets
            .filter(asset => asset.kind === 'repo')
            .map(asset => (
              <li key={asset.id}>
                <span className="font-medium">{asset.name}</span> <span className="text-sm text-muted-foreground">{asset.repo}</span>
              </li>
            ))}
          {websites.map(asset => (
            <li key={asset.id} className="flex flex-wrap items-center gap-2">
              <form action={setWebsiteUrlAction.bind(null, business.slug, asset.id)} className="flex items-center gap-2">
                <label className="flex items-center gap-2">
                  <span className="font-medium">Website</span>
                  <input name="url" defaultValue={asset.url ?? ''} required className={input} aria-label={`URL of ${asset.name}`} />
                </label>
                <Button type="submit" variant="secondary">
                  Save
                </Button>
              </form>
              <form action={removeWebsiteAction.bind(null, business.slug, asset.id)}>
                <Button type="submit" variant="ghost">
                  Remove
                </Button>
              </form>
            </li>
          ))}
        </ul>
        <form action={addWebsiteAction.bind(null, business.slug)} className="flex items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-sm text-muted-foreground">Website URL</span>
            <input name="url" required placeholder="https://example.com" list="suggested-sites" className={input} />
            <datalist id="suggested-sites">
              {suggested.map(url => (
                <option key={url} value={url} />
              ))}
            </datalist>
          </label>
          <Button type="submit">Add website</Button>
        </form>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="standards">
        <h2 id="standards" className="text-lg font-semibold">
          Standards
        </h2>
        <form action={setPacksAction.bind(null, business.slug)} className="flex flex-col gap-2">
          <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
            {builtinPacks().map(pack => (
              <label key={pack.id} className="flex items-center gap-2" title={pack.description}>
                <input type="checkbox" name="pack" value={pack.id} defaultChecked={adopted.includes(pack.id)} />
                <span>{pack.title}</span>
                <span className="text-xs text-muted-foreground">{pack.entries.length}</span>
              </label>
            ))}
          </div>
          <div>
            <Button type="submit" variant="secondary">
              Save standards
            </Button>
          </div>
        </form>
      </section>

      <form action={runChecksAction.bind(null, business.slug)}>
        <Button type="submit" disabled={running || assets.length === 0}>
          {running ? 'Checking…' : 'Run checks'}
        </Button>
      </form>

      <LiveGrid slug={business.slug} initial={grid} />
    </main>
  )
}
