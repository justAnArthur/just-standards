'use client'
// The business's team in its settings: members (from the GitHub org or invited), invites not yet taken up, an owner's
// invite form, who owns each asset, and the nightly check.
import Button from '@justanarthur/modo-ui/components/actions/button'
import Badge from '@justanarthur/modo-ui/components/data-display/badge'
import Field from '@justanarthur/modo-ui/components/inputs/field'
import Input from '@justanarthur/modo-ui/components/inputs/input'
import Select from '@justanarthur/modo-ui/components/inputs/select'
import Switch from '@justanarthur/modo-ui/components/inputs/switch'
import { useRouter } from 'next/navigation'
import { startTransition, useState } from 'react'
import type { FormResult } from '../../../actions.ts'
import { Submit } from '../../../_ui/submit.tsx'
import { type FormAction, useAction } from '../../../_ui/use-action.ts'
import { Saved } from '../forms.tsx'

/** Runs a server action from a button, refreshes, and keeps its refusal to show. */
function useRun() {
  const router = useRouter()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<string>()
  const run = (key: string, work: () => Promise<FormResult>) => {
    setBusy(key)
    startTransition(async () => {
      const result = await work()
      setBusy(undefined)
      setError(result.error)
      router.refresh()
    })
  }
  return { busy, error, run }
}

function Refusal({ error }: { error?: string }) {
  if (!error) return null
  return (
    <p role="alert" className="m-0 text-caption text-destructive-strong">
      {error}
    </p>
  )
}

export interface MemberView {
  userId: string
  name: string
  login: string | null
  role: 'owner' | 'member'
  source: 'github' | 'invite'
  canApprove: string[]
  remove?: () => Promise<FormResult>
  /** Sets which items' fixes they may approve: for an owner looking at a member. */
  setApprove?: FormAction
}

export interface InviteView {
  id: string
  login: string
  role: 'owner' | 'member'
  invitedBy: string | null
  takeBack?: () => Promise<FormResult>
}

export function TeamPanel({ members, invites, invite }: { members: MemberView[]; invites: InviteView[]; invite?: FormAction }) {
  const { busy, error, run } = useRun()
  return (
    <div className="flex flex-col gap-4">
      <Refusal error={error} />
      <ul aria-label="Members" className="m-0 flex list-none flex-col rounded-xl border border-border p-0">
        {members.map(member => (
          <li key={member.userId} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-border border-b px-3 py-2 last:border-b-0">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body text-foreground">{member.name}</span>
              <span className="text-caption text-muted-foreground">
                {member.login ? `@${member.login} · ` : ''}
                {member.source === 'github' ? 'from the GitHub org' : 'invited'}
              </span>
            </span>
            <Badge variant="outline" size="compact">
              {member.role === 'owner' ? 'Owner' : 'Member'}
            </Badge>
            {member.role === 'owner' ? (
              <span className="basis-full text-caption text-muted-foreground">Approves and merges any fix.</span>
            ) : member.setApprove ? (
              <ApproveForm name={member.name} patterns={member.canApprove} action={member.setApprove} />
            ) : (
              <span className="basis-full text-caption text-muted-foreground">
                {member.canApprove.length ? `Approves fixes of ${member.canApprove.join(', ')}.` : 'Approves no fixes.'}
              </span>
            )}
            {member.remove && (
              <Button
                type="button"
                variant="ghost"
                size="compact"
                loading={busy === member.userId}
                aria-label={`Remove ${member.name}`}
                onClick={() => run(member.userId, member.remove!)}
              >
                Remove
              </Button>
            )}
          </li>
        ))}
      </ul>
      {invites.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="m-0 text-body weight-medium text-foreground">Invites not taken up yet</h3>
          <ul aria-label="Invites" className="m-0 flex list-none flex-col rounded-xl border border-border p-0">
            {invites.map(pending => (
              <li key={pending.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-border border-b px-3 py-2 last:border-b-0">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="text-body text-foreground">@{pending.login}</span>
                  <span className="text-caption text-muted-foreground">
                    as {pending.role === 'owner' ? 'an owner' : 'a member'}
                    {pending.invitedBy ? `, by ${pending.invitedBy}` : ''}; they get in by signing in with GitHub
                  </span>
                </span>
                {pending.takeBack && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="compact"
                    loading={busy === pending.id}
                    aria-label={`Take back the invite of @${pending.login}`}
                    onClick={() => run(pending.id, pending.takeBack!)}
                  >
                    Take back
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {invite ? <InviteForm action={invite} /> : <p className="m-0 text-caption text-muted-foreground">Only an owner invites people and removes them.</p>}
    </div>
  )
}

function InviteForm({ action }: { action: FormAction }) {
  const { result, pending, onSubmit, touched } = useAction(action)
  const [login, setLogin] = useState('')
  const [role, setRole] = useState('member')
  const [last, setLast] = useState(result)
  if (last !== result) {
    setLast(result)
    if (result.saved) setLogin('')
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <input type="hidden" name="role" value={role} />
      <div className="flex flex-wrap items-end gap-2">
        <Field invalid={Boolean(result.error)} className="min-w-48 flex-1">
          <Field.Label>Invite by GitHub login</Field.Label>
          <Input
            variant="bordered"
            size="compact"
            name="login"
            required
            placeholder="octocat"
            autoComplete="off"
            value={login}
            onValueChange={next => {
              setLogin(next)
              touched()
            }}
          />
        </Field>
        <Field className="w-36">
          <Field.Label>As</Field.Label>
          <Select size="compact" value={role} onValueChange={setRole}>
            <Select.Trigger variant="bordered" aria-label="Role" />
            <Select.Content>
              <Select.Item value="member">Member</Select.Item>
              <Select.Item value="owner">Owner</Select.Item>
            </Select.Content>
          </Select>
        </Field>
        <Submit size="compact" variant="secondary" pending={pending}>
          Invite
        </Submit>
      </div>
      {result.error ? (
        <p role="alert" className="m-0 text-caption text-destructive-strong">
          {result.error}
        </p>
      ) : (
        <p className="m-0 text-caption text-muted-foreground">They sign in with GitHub; the invite lets them in and makes them a member.</p>
      )}
      <Saved result={result}>Invited.</Saved>
    </form>
  )
}

export interface AssetOwnerView {
  id: string
  name: string
  kind: string
  ownerId: string | null
  set: (ownerId: string) => Promise<FormResult>
}

/** Who answers for each asset: one member, or nobody. */
export function AssetOwners({ assets, members }: { assets: AssetOwnerView[]; members: { userId: string; name: string }[] }) {
  const { error, run } = useRun()
  if (!assets.length) return <p className="m-0 text-body text-muted-foreground">No assets yet.</p>
  return (
    <div className="flex flex-col gap-2">
      <Refusal error={error} />
      <ul aria-label="Asset owners" className="m-0 flex list-none flex-col rounded-xl border border-border p-0">
        {assets.map(asset => (
          <li key={asset.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-border border-b px-3 py-2 last:border-b-0">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body text-foreground">{asset.name}</span>
              <span className="text-caption text-muted-foreground">{asset.kind}</span>
            </span>
            <Select size="compact" value={asset.ownerId ?? ''} onValueChange={next => run(asset.id, () => asset.set(next))}>
              <Select.Trigger variant="bordered" aria-label={`Owner of ${asset.name}`} className="w-48" />
              <Select.Content align="end">
                <Select.Item value="">Nobody</Select.Item>
                {members.map(member => (
                  <Select.Item key={member.userId} value={member.userId}>
                    {member.name}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The nightly check, on or off. */
export function NightlySwitch({ on, set }: { on: boolean; set: (on: boolean) => Promise<FormResult> }) {
  const { busy, error, run } = useRun()
  return (
    <div className="flex flex-col gap-1">
      <Switch
        label="Check changed repos every night"
        checked={on}
        aria-busy={busy === 'nightly'}
        onCheckedChange={next => busy !== 'nightly' && run('nightly', () => set(next))}
      />
      <p className="m-0 text-caption text-muted-foreground">
        At 03:00 UTC, each repo pushed to since the last run is checked again, with its websites. Unchanged repos aren’t.
      </p>
      <Refusal error={error} />
    </div>
  )
}

/** The preset that fixes for the business when none is picked: one on your own machines. */
export function DefaultWorker({
  value,
  options,
  set,
}: {
  value: string
  options: { value: string; label: string }[]
  set: (value: string) => Promise<FormResult>
}) {
  const { error, run } = useRun()
  if (!options.length)
    return (
      <p className="m-0 rounded-box bg-muted px-3 py-2 text-body text-foreground">
        No worker presets yet: connect a machine on the{' '}
        <a href="/machines" className="underline underline-offset-4">
          Machines
        </a>{' '}
        page, and its presets show here to pick from.
      </p>
    )
  return (
    <div className="flex flex-col gap-1">
      <Field className="w-full max-w-sm">
        <Field.Label>Default worker</Field.Label>
        <Select size="compact" value={value} onValueChange={next => run('worker', () => set(next))}>
          <Select.Trigger variant="bordered" aria-label="Default worker" />
          <Select.Content>
            <Select.Item value="">None: pick one each time</Select.Item>
            {options.map(option => (
              <Select.Item key={option.value} value={option.value}>
                {option.label}
              </Select.Item>
            ))}
          </Select.Content>
        </Select>
      </Field>
      <Refusal error={error} />
    </div>
  )
}

/** Which items' fixes a member may approve and merge, for an owner to set: `pack/item`, `pack/*` or `*`. */
function ApproveForm({ name, patterns, action }: { name: string; patterns: string[]; action: FormAction }) {
  const { result, pending, onSubmit, touched } = useAction(action)
  return (
    <form onSubmit={onSubmit} onChange={touched} className="flex basis-full flex-wrap items-end gap-2">
      <Field invalid={Boolean(result.error)} className="min-w-48 flex-1">
        <Field.Label>{`Fixes ${name} may approve`}</Field.Label>
        <Input variant="bordered" size="compact" name="patterns" defaultValue={patterns.join(', ')} placeholder="seo/*, website/icons" autoComplete="off" />
      </Field>
      <Submit variant="secondary" size="compact" pending={pending}>
        Save
      </Submit>
      {result.error && (
        <p role="alert" className="m-0 basis-full text-caption text-destructive-strong">
          {result.error}
        </p>
      )}
    </form>
  )
}
