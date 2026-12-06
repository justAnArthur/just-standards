import Button from '@justanarthur/modo-ui/components/actions/button'
import { pendingPairing } from '../../../src/machines/index.ts'
import { signedInPage } from '../../_ui/session.ts'
import { Shell } from '../../_ui/shell.tsx'
import { Submit } from '../../_ui/submit.tsx'
import { decidePairingAction } from '../../actions.ts'
import { CodeForm } from '../approve.tsx'

export const dynamic = 'force-dynamic'

const PLATFORM: Record<string, string> = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }

/** Where a runner's code is approved: the machine it names, then Connect or Deny. */
export default async function PairPage({ searchParams }: { searchParams: Promise<{ code?: string; done?: string; error?: string }> }) {
  const { user, database, nav } = await signedInPage()
  const { code, done, error } = await searchParams
  const waiting = code ? await pendingPairing(database, code) : undefined
  return (
    <Shell login={user.login} businesses={nav} crumbs={[{ label: 'Machines', href: '/machines' }, { label: 'Pair' }]}>
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 py-8 sm:px-6">
        <h1 className="m-0 text-display text-foreground">Pair a machine</h1>
        {done === 'approved' ? (
          <div role="status" className="flex flex-col gap-2">
            <p className="m-0 text-body text-foreground">Connected. Go back to your terminal: the runner gets its token within a few seconds.</p>
            <a href="/machines" className="text-body text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground">
              See your machines
            </a>
          </div>
        ) : done === 'denied' ? (
          <p role="status" className="m-0 text-body text-foreground">
            Denied. That runner gets no token; run connect again if it was yours.
          </p>
        ) : waiting ? (
          <section aria-labelledby="ask" className="flex flex-col gap-4 rounded-xl border border-border p-4">
            <h2 id="ask" className="m-0 text-subtitle text-foreground">
              Connect “{waiting.name}” to @{user.login}?
            </h2>
            <p className="m-0 text-body text-muted-foreground">
              A {PLATFORM[waiting.platform] ?? waiting.platform} machine asked with the code{' '}
              <span className="font-mono text-foreground">{waiting.userCode}</span>. Connect it only if you started that pairing yourself: it will be able to
              pick up fix runs you start, on your machine.
            </p>
            <div className="flex flex-wrap gap-2">
              <form action={decidePairingAction.bind(null, waiting.userCode, true)}>
                <Submit>Connect</Submit>
              </form>
              <form action={decidePairingAction.bind(null, waiting.userCode, false)}>
                <Button type="submit" variant="ghost">
                  Deny
                </Button>
              </form>
            </div>
          </section>
        ) : (
          <div className="flex flex-col gap-3">
            {(code || error) && (
              <p role="alert" className="m-0 rounded-box bg-destructive-wash px-3 py-2 text-body text-destructive-strong">
                That code isn’t waiting for an answer: it may have expired after 10 minutes, or been used. Run connect again for a new one.
              </p>
            )}
            <p className="m-0 text-body text-muted-foreground">
              Run <span className="font-mono text-foreground">bunx just-standards-runner connect</span> on the machine, then enter the code it prints.
            </p>
            <CodeForm initial={code} />
          </div>
        )}
      </div>
    </Shell>
  )
}
