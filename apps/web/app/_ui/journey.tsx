// The journey's steps every setup screen shows, numbered once: the account's (sign in, install the App, pick repos) and
// then a business's (standards, websites and context, a machine, the first run).
import type { ReactNode } from 'react'
import { LinkButton } from './link-button.tsx'
import type { StepState } from './setup-state.ts'
import { Step } from './steps.tsx'

export const STEP = { signIn: 1, install: 2, repos: 3, standards: 4, details: 5, machine: 6, run: 7 } as const

export const TITLE = {
  signIn: 'Sign in with GitHub',
  install: 'Install the GitHub App',
  repos: 'Pick repos: a business each',
  standards: 'Pick standards',
  details: 'Assets: websites and standards',
  machine: 'Connect your machine',
  run: 'First run',
} as const

/** Why the App and what installing it does, with the way there and the way back. */
export function InstallBody({ install }: { install?: string }) {
  if (!install)
    return (
      <p role="alert" className="text-body text-destructive-strong">
        The GitHub App isn't configured on this deployment yet.
      </p>
    )
  return (
    <>
      <p className="text-body text-muted-foreground">
        The App reads the repos you pick, and later opens pull requests for Fix runs. Install it on your account or an organization: each one becomes an account
        here, and each repo you pick in it a business.
      </p>
      <div className="flex flex-wrap gap-2">
        <LinkButton href={install} external size="compact" trailingIcon="arrow-right">
          Install on GitHub
        </LinkButton>
        <LinkButton href="/onboarding/repos" variant="tertiary" size="compact">
          I've installed it
        </LinkButton>
      </div>
      <p className="text-caption text-muted-foreground">GitHub brings you back here once it's installed.</p>
    </>
  )
}

/** Steps 1 and 2, with the account's state. */
export function AccountSteps({ login, accounts, install }: { login?: string; accounts: string[]; install?: string }) {
  const installState: StepState = !login ? 'todo' : accounts.length ? 'done' : 'current'
  return (
    <>
      {login && <Step number={STEP.signIn} title={TITLE.signIn} state="done" summary={`Signed in as @${login}`} />}
      <Step
        number={STEP.install}
        title={TITLE.install}
        state={installState}
        summary={accounts.length > 0 && `Installed on ${accounts.join(', ')}`}
        action={
          installState === 'done' &&
          install && (
            <LinkButton href={install} external variant="ghost" size="compact">
              Add an account
            </LinkButton>
          )
        }
      >
        <InstallBody install={install} />
      </Step>
    </>
  )
}

/** Steps 3 to 7 before a business exists: what comes, muted. */
export function BusinessStepsAhead({ from = STEP.repos }: { from?: number }) {
  const ahead: { key: keyof typeof STEP; summary?: ReactNode }[] = [
    { key: 'repos' },
    { key: 'standards' },
    { key: 'details' },
    { key: 'machine', summary: 'Optional: for Fix runs on your own computer' },
    { key: 'run' },
  ]
  return ahead
    .filter(step => STEP[step.key] >= from)
    .map(step => (
      <Step key={step.key} number={STEP[step.key]} title={TITLE[step.key]} state={step.key === 'machine' ? 'later' : 'todo'} summary={step.summary} />
    ))
}
