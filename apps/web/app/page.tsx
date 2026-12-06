import { Button } from '@justanarthur/modo-ui/components/actions/button'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { currentUser, githubReady } from '../src/auth/index.ts'
import { env } from '../src/env/index.ts'
import { signInWithGithub } from './actions.ts'

export const dynamic = 'force-dynamic'

const ERRORS: Record<string, string> = {
  forbidden: "This GitHub account isn't invited yet. Ask the owner to add your login.",
  unable_to_create_user: "This GitHub account isn't invited yet. Ask the owner to add your login.",
}

export default async function Home({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentUser(await headers())) redirect('/dashboard')
  const { error } = await searchParams
  const ready = githubReady(env())
  return (
    <main className="min-h-dvh grid place-items-center p-6">
      <div className="w-full max-w-sm flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-semibold">just-standards</h1>
          <p className="text-muted-foreground">
            Every business measured against its standards. Sign in, pick your repos and standards, and watch the grid fill.
          </p>
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {ERRORS[error.toLowerCase()] ?? `Sign-in failed: ${error}`}
          </p>
        )}
        <form action={signInWithGithub}>
          <Button type="submit" className="w-full" disabled={!ready}>
            Sign in with GitHub
          </Button>
        </form>
        {!ready && <p className="text-sm text-muted-foreground">GitHub sign-in isn't configured on this deployment yet.</p>}
      </div>
    </main>
  )
}
