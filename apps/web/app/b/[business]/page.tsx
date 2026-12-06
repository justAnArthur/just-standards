import { Button } from '@justanarthur/modo-ui/components/actions/button'
import { headers } from 'next/headers'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { currentUser } from '../../../src/auth/index.ts'
import { assetsOf, businessFor, NotAllowed } from '../../../src/businesses/index.ts'
import { db } from '../../../src/db/index.ts'
import { renameAction } from '../../actions.ts'

export const dynamic = 'force-dynamic'

export default async function BusinessPage({ params }: { params: Promise<{ business: string }> }) {
  const user = await currentUser(await headers())
  if (!user) redirect('/')
  const { business: slug } = await params
  const database = await db()
  const business = await businessFor(database, user.id, slug).catch(error => {
    if (error instanceof NotAllowed) notFound()
    throw error
  })
  const assets = await assetsOf(database, business.id)
  return (
    <main className="mx-auto max-w-3xl p-6 flex flex-col gap-6">
      <nav className="text-sm">
        <Link href="/dashboard" className="underline">
          Dashboard
        </Link>
      </nav>
      <h1 className="text-2xl font-semibold">{business.name}</h1>
      <form action={renameAction.bind(null, business.slug)} className="flex items-end gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-sm text-muted-foreground">Name</span>
          <input name="name" defaultValue={business.name} required maxLength={100} className="border rounded px-2 py-1" />
        </label>
        <Button type="submit" variant="secondary">
          Rename
        </Button>
      </form>
      <section className="flex flex-col gap-2" aria-labelledby="assets">
        <h2 id="assets" className="text-lg font-semibold">
          Assets
        </h2>
        {assets.length === 0 && <p className="text-muted-foreground">No assets yet.</p>}
        <ul className="flex flex-col gap-1">
          {assets.map(asset => (
            <li key={asset.id}>
              <span className="font-medium">{asset.name}</span> <span className="text-sm text-muted-foreground">{asset.repo ?? asset.url}</span>
            </li>
          ))}
        </ul>
        <Link href="/onboarding/repos" className="text-sm underline">
          Pick repos
        </Link>
      </section>
    </main>
  )
}
