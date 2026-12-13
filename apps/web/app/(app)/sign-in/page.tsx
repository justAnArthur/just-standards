import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { currentUser, githubReady } from '../../../src/auth/index.ts'
import { env } from '../../../src/env/index.ts'
import { BusinessStepsAhead, STEP, TITLE } from '../_ui/journey.tsx'
import { Step, Steps } from '../_ui/steps.tsx'
import { Submit } from '../_ui/submit.tsx'
import { signInWithGithub } from '../actions.ts'

export const dynamic = 'force-dynamic'

const ERRORS: Record<string, string> = {
  forbidden: "This GitHub account isn't invited yet. Ask the owner to add your login.",
  unable_to_create_user: "This GitHub account isn't invited yet. Ask the owner to add your login.",
}

/** Step 1: sign in. The rest of the journey shows ahead, muted. */
export default async function Home({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentUser(await headers())) redirect('/dashboard')
  const { error } = await searchParams
  const ready = githubReady(env())
  return (
    <main id="main" className="min-h-dvh bg-background">
      <Steps
        title="Set up just-standards"
        lead="Every business measured against its standards: sign in, pick your repos and standards, and watch the grid fill."
      >
        <Step number={STEP.signIn} title={TITLE.signIn} state="current">
          <p className="text-body text-muted-foreground">Your GitHub account is who you are here; nothing is installed yet.</p>
          {error && (
            <p role="alert" className="rounded-box bg-destructive-wash px-3 py-2 text-body text-destructive-strong">
              {ERRORS[error.toLowerCase()] ?? `Sign-in failed: ${error}`}
            </p>
          )}
          <form action={signInWithGithub}>
            <Submit size="compact" disabled={!ready}>
              Sign in with GitHub
            </Submit>
          </form>
          {!ready && <p className="text-caption text-muted-foreground">GitHub sign-in isn't configured on this deployment yet.</p>}
        </Step>
        <Step number={STEP.install} title={TITLE.install} state="todo" />
        <BusinessStepsAhead />
      </Steps>
    </main>
  )
}
