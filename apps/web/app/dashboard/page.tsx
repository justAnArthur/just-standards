import { Button } from '@justanarthur/modo-ui/components/actions/button'
import { EmptyState } from '@justanarthur/modo-ui/components/feedback/empty-state'
import { headers } from 'next/headers'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { currentUser } from '../../src/auth/index.ts'
import { businessesOf } from '../../src/businesses/index.ts'
import { db } from '../../src/db/index.ts'
import { installUrl } from '../../src/github/index.ts'
import { signOut } from '../actions.ts'

export const dynamic = 'force-dynamic'

export default async function Dashboard() {
  const user = await currentUser(await headers())
  if (!user) redirect('/')
  const businesses = await businessesOf(await db(), user.id)
  const install = installUrl()
  return (
    <main className="min-h-dvh flex flex-col">
      <header className="flex items-center justify-between px-6 py-4 border-b border-black/10">
        <span className="font-semibold">just-standards</span>
        <form action={signOut}>
          <Button type="submit" variant="ghost">
            Sign out
          </Button>
        </form>
      </header>
      <section className="mx-auto w-full max-w-3xl p-6 flex flex-col gap-6">
        <h1 className="text-2xl font-semibold">Hi @{user.login}</h1>
        {businesses.length === 0 ? (
          <EmptyState
            title="No businesses yet"
            description="Install the GitHub App on an account or organization and pick its repos to start."
            actions={
              <>
                {install && <a href={install}>Install the GitHub App</a>}
                <Link href="/onboarding/repos">I've installed it</Link>
              </>
            }
          />
        ) : (
          <>
            <ul className="flex flex-col gap-2" aria-label="Businesses">
              {businesses.map(business => (
                <li key={business.id} className="flex items-baseline gap-2">
                  <Link href={`/b/${business.slug}`} className="font-medium underline">
                    {business.name}
                  </Link>
                  <span className="text-sm text-muted-foreground">
                    @{business.account} · {business.assets} {business.assets === 1 ? 'asset' : 'assets'}
                  </span>
                </li>
              ))}
            </ul>
            <Link href="/onboarding/repos" className="text-sm underline">
              Pick repos
            </Link>
          </>
        )}
      </section>
    </main>
  )
}
