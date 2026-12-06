import { Button } from '@justanarthur/modo-ui/components/actions/button'
import { EmptyState } from '@justanarthur/modo-ui/components/feedback/empty-state'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { currentUser } from '../../src/auth/index.ts'
import { signOut } from '../actions.ts'

export const dynamic = 'force-dynamic'

export default async function Dashboard() {
  const user = await currentUser(await headers())
  if (!user) redirect('/')
  const login = (user as { login?: string | null }).login ?? user.name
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
      <section className="flex-1 grid place-items-center p-6">
        <div className="flex flex-col items-center gap-4">
          <h1 className="text-2xl font-semibold">Hi @{login}</h1>
          <EmptyState title="No businesses yet" description="Install the GitHub App on an account or organization and pick its repos to start." />
        </div>
      </section>
    </main>
  )
}
