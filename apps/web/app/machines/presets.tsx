'use client'
// A machine's worker presets: each one's profile, model, effort and permission mode, edited in place; a new one; the
// machine disconnected.
import Button from '@justanarthur/modo-ui/components/actions/button'
import Badge from '@justanarthur/modo-ui/components/data-display/badge'
import Field from '@justanarthur/modo-ui/components/inputs/field'
import Input from '@justanarthur/modo-ui/components/inputs/input'
import Select from '@justanarthur/modo-ui/components/inputs/select'
import { useRouter } from 'next/navigation'
import { startTransition, useId, useState } from 'react'
import type { FormResult } from '../actions.ts'
import { Submit } from '../_ui/submit.tsx'
import { type FormAction, useAction } from '../_ui/use-action.ts'

export interface PresetView {
  id: string
  label: string
  profile: string
  model: string
  effort: string
  permissionMode: string
  allow: string[]
  maxCostUsd: number
  remove: () => Promise<FormResult>
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const MODES: [string, string][] = [
  ['acceptEdits', 'Accept edits, ask for the rest'],
  ['manual', 'Ask for everything'],
  ['auto', 'Claude Code decides what is safe'],
  ['dontAsk', 'Deny what isn’t allowed'],
  ['plan', 'Plan only, no edits'],
  ['bypassPermissions', 'Bypass: ask for nothing (only where the machine allows it)'],
]

function Choice({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string
  name: string
  value: string
  options: [string, string][]
  onChange: (v: string) => void
}) {
  return (
    <Field>
      <Field.Label>{label}</Field.Label>
      <input type="hidden" name={name} value={value} />
      <Select size="compact" value={value} onValueChange={onChange}>
        <Select.Trigger variant="bordered" aria-label={label} />
        <Select.Content>
          {options.map(([v, text]) => (
            <Select.Item key={v} value={v}>
              {text}
            </Select.Item>
          ))}
        </Select.Content>
      </Select>
    </Field>
  )
}

/** One preset's form; a new one when `preset` is left out. */
export function PresetForm({ preset, profiles, save, onDone }: { preset?: PresetView; profiles: string[]; save: FormAction; onDone?: () => void }) {
  const { result, pending, onSubmit, touched } = useAction(save)
  const [profile, setProfile] = useState(preset?.profile ?? profiles[0] ?? '~/.claude')
  const [effort, setEffort] = useState(preset?.effort ?? 'medium')
  const [mode, setMode] = useState(preset?.permissionMode ?? 'acceptEdits')
  const [last, setLast] = useState(result)
  if (last !== result) {
    setLast(result)
    if (result.saved) onDone?.()
  }
  const profileOptions: [string, string][] = [...new Set([...profiles, profile])].map(p => [p, p])
  return (
    <form onSubmit={onSubmit} onChange={touched} className="grid gap-3 sm:grid-cols-2">
      <Field>
        <Field.Label>Id</Field.Label>
        <Input
          variant="bordered"
          size="compact"
          name="id"
          defaultValue={preset?.id ?? ''}
          readOnly={Boolean(preset)}
          required
          placeholder="careful"
          className="font-mono"
        />
      </Field>
      <Field>
        <Field.Label>Label</Field.Label>
        <Input variant="bordered" size="compact" name="label" defaultValue={preset?.label ?? ''} required placeholder="Careful, on Opus" />
      </Field>
      <Choice label="Claude Code profile" name="profile" value={profile} options={profileOptions} onChange={setProfile} />
      <Field>
        <Field.Label>Model</Field.Label>
        <Input variant="bordered" size="compact" name="model" defaultValue={preset?.model ?? 'sonnet'} required placeholder="sonnet, opus or a model id" />
      </Field>
      <Choice label="Effort" name="effort" value={effort} options={EFFORTS.map(e => [e, e])} onChange={setEffort} />
      <Choice label="Permissions" name="permissionMode" value={mode} options={MODES} onChange={setMode} />
      {mode === 'bypassPermissions' && (
        <p className="m-0 text-caption text-muted-foreground">
          Runs every tool without asking, but only on a machine whose owner ran <code>just-standards-runner bypass on</code> there. Other machines ask in the
          app instead, as Accept edits does.
        </p>
      )}
      <Field>
        <Field.Label>Cost cap, USD</Field.Label>
        <Input variant="bordered" size="compact" name="maxCostUsd" type="number" min={1} max={500} defaultValue={String(preset?.maxCostUsd ?? 10)} required />
        <Field.Description>A run stops once it and its reviews cost this much.</Field.Description>
      </Field>
      <Field className="sm:col-span-2">
        <Field.Label>Allowed without asking</Field.Label>
        <Input
          variant="bordered"
          size="compact"
          name="allow"
          defaultValue={(preset?.allow ?? []).join(', ')}
          placeholder="Bash(bun test:*), Bash(git status)"
        />
        <Field.Description>Claude Code allow rules, comma-separated. A fix asks you in the app for anything else.</Field.Description>
      </Field>
      {result.error && (
        <p role="alert" className="m-0 text-caption text-destructive-strong sm:col-span-2">
          {result.error}
        </p>
      )}
      <div className="flex justify-end gap-2 sm:col-span-2">
        {onDone && (
          <Button type="button" variant="ghost" size="compact" onClick={onDone}>
            Cancel
          </Button>
        )}
        <Submit size="compact" variant="secondary" pending={pending}>
          {preset ? 'Save preset' : 'Add preset'}
        </Submit>
      </div>
    </form>
  )
}

export function Presets({
  presets,
  profiles,
  save,
  revoke,
}: {
  presets: PresetView[]
  profiles: string[]
  save: FormAction
  revoke: () => Promise<FormResult>
}) {
  const router = useRouter()
  const [open, setOpen] = useState<string>()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<string>()
  const id = useId()
  const run = (key: string, work: () => Promise<FormResult>) => {
    setBusy(key)
    startTransition(async () => {
      const result = await work()
      setBusy(undefined)
      setError(result.error)
      router.refresh()
    })
  }
  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="m-0 text-caption text-destructive-strong">
          {error}
        </p>
      )}
      <ul aria-label="Worker presets" className="m-0 flex list-none flex-col rounded-xl border border-border p-0">
        {presets.map(preset => (
          <li key={preset.id} className="flex flex-col gap-2 border-border border-b px-3 py-2 last:border-b-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex min-w-0 flex-1 basis-full flex-col sm:basis-0">
                <span className="text-body text-foreground">{preset.label}</span>
                <span className="text-caption text-muted-foreground">
                  <span className="font-mono">{preset.id}</span> · {preset.model} · {preset.effort} effort · {preset.profile}
                </span>
              </span>
              <Badge variant="outline" size="compact">
                {MODES.find(([v]) => v === preset.permissionMode)?.[1] ?? preset.permissionMode}
              </Badge>
              <Button
                type="button"
                variant="ghost"
                size="compact"
                aria-expanded={open === preset.id}
                aria-controls={`${id}-${preset.id}`}
                onClick={() => setOpen(open === preset.id ? undefined : preset.id)}
              >
                Edit
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="compact"
                loading={busy === preset.id}
                aria-label={`Remove the preset ${preset.label}`}
                onClick={() => run(preset.id, preset.remove)}
              >
                Remove
              </Button>
            </div>
            <div id={`${id}-${preset.id}`} hidden={open !== preset.id}>
              {open === preset.id && <PresetForm preset={preset} profiles={profiles} save={save} onDone={() => setOpen(undefined)} />}
            </div>
          </li>
        ))}
      </ul>
      {open === 'new' ? (
        <PresetForm profiles={profiles} save={save} onDone={() => setOpen(undefined)} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="compact" onClick={() => setOpen('new')}>
            Add a preset
          </Button>
          <Button type="button" variant="ghost" size="compact" loading={busy === 'revoke'} onClick={() => run('revoke', revoke)}>
            Disconnect this machine
          </Button>
        </div>
      )}
    </div>
  )
}
