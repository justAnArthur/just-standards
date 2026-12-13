import { StatusDot } from '@justanarthur/modo-ui/components/feedback/status-dot'
import { machinesOf, workersOf } from '../../../src/machines/index.ts'
import { plural, signedInPage } from '../_ui/session.ts'
import { Shell } from '../_ui/shell.tsx'
import { removeWorkerAction, revokeMachineAction, saveWorkerAction } from '../actions.ts'
import { when } from '../b/[business]/run-facts.ts'
import { Command } from './command.tsx'
import { Presets } from './presets.tsx'

export const dynamic = 'force-dynamic'

function Section({ id, title, lead, children }: { id: string; title: string; lead?: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 border-border border-t pt-5">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="m-0 text-title text-foreground">
          {title}
        </h2>
        {lead && <p className="m-0 text-body text-muted-foreground">{lead}</p>}
      </div>
      {children}
    </section>
  )
}

/** Your machines: how to connect one, each one's state, the repos it has, and its worker presets. */
export default async function MachinesPage() {
  const { user, database, nav } = await signedInPage()
  const machines = await machinesOf(database, user.id)
  const presets = new Map(await Promise.all(machines.map(async machine => [machine.id, await workersOf(database, machine.id)] as const)))
  return (
    <Shell login={user.login} businesses={nav} crumbs={[{ label: 'Machines' }]}>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6">
        <header className="flex flex-col gap-1">
          <h1 className="m-0 text-display text-foreground">Machines</h1>
          <p className="m-0 text-body text-muted-foreground">
            Fix runs happen on your own computer, in your checkouts, with your Claude Code. A machine you connect here picks them up.
          </p>
        </header>

        <Section id="connect" title="Connect a machine" lead="In a terminal on the computer, with Bun installed:">
          <ol className="m-0 flex min-w-0 list-decimal flex-col gap-3 pl-5 text-body text-foreground">
            <li>
              <div className="flex min-w-0 flex-col gap-2">
                Start pairing. It prints a code and this site’s address.
                <Command text="bunx just-standards-runner connect" label="Start pairing" />
              </div>
            </li>
            <li>
              Open{' '}
              <a href="/machines/pair" className="underline decoration-border underline-offset-4 hover:decoration-foreground">
                the pairing page
              </a>{' '}
              and enter the code. The machine shows up below.
            </li>
            <li>
              <div className="flex min-w-0 flex-col gap-2">
                Keep it running: in that terminal, or, if you want, as a background service that starts at login (launchd on macOS, a systemd user unit on
                Linux). Nothing is installed until you run this:
                <Command text="bun add -g just-standards-runner && just-standards-runner service install" label="Install the background service" />
              </div>
            </li>
          </ol>
          <p className="m-0 text-caption text-muted-foreground">
            The runner sends its Claude Code profiles (their folders, whether they are signed in, and the account’s email), and the GitHub repos it finds under
            ~/Projects with their paths. During a fix you started, it also sends what Claude Code prints there, and the tools it asks to use, so you can follow
            and answer it here. It never sends tokens. It only talks to this site, over HTTPS; nothing listens on your computer.
          </p>
          <p className="m-0 text-caption text-muted-foreground">
            The runner brings the just-standards CLI that fix runs use, so there is nothing else of ours to install. Fix runs also need Claude Code and{' '}
            <span className="font-mono">gh</span> on that machine, signed in to GitHub: the fix opens its pull request from there.
          </p>
        </Section>

        <Section id="yours" title="Your machines" lead={machines.length ? undefined : 'None connected yet.'}>
          {machines.map(machine => {
            const profiles = machine.profiles.map(p => p.configDir)
            return (
              <article key={machine.id} aria-labelledby={`m-${machine.id}`} className="flex flex-col gap-3 rounded-xl border border-border p-4">
                <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <h3 id={`m-${machine.id}`} className="m-0 text-subtitle text-foreground">
                    {machine.name}
                  </h3>
                  <span className="flex items-center gap-1.5 text-caption text-foreground">
                    <StatusDot status={machine.online ? 'success' : 'idle'} />
                    {machine.online ? 'Online' : machine.lastSeenAt ? `Offline since ${when(machine.lastSeenAt)}` : 'Waiting for its first heartbeat'}
                  </span>
                  <span className="ml-auto text-caption text-muted-foreground">
                    {machine.platform}
                    {machine.version ? ` · runner ${machine.version}` : ''}
                  </span>
                </header>
                <p className="m-0 text-caption text-muted-foreground">
                  {plural(machine.profiles.length, 'Claude Code profile')}
                  {machine.profiles.length ? ` (${machine.profiles.map(p => `${p.label}${p.signedIn ? '' : ', not signed in'}`).join('; ')})` : ''} ·{' '}
                  {plural(machine.checkouts.length, 'checkout')}
                </p>
                <h4 className="m-0 text-body weight-medium text-foreground">Worker presets</h4>
                <Presets
                  presets={(presets.get(machine.id) ?? []).map(preset => ({ ...preset, remove: removeWorkerAction.bind(null, machine.id, preset.id) }))}
                  profiles={profiles}
                  save={saveWorkerAction.bind(null, machine.id)}
                  revoke={revokeMachineAction.bind(null, machine.id)}
                />
              </article>
            )
          })}
        </Section>
      </div>
    </Shell>
  )
}
