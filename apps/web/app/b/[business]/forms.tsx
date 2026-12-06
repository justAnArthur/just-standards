'use client'
// The business's own forms, shared by its setup steps and its Edit pane: name, standards, websites, context. Each
// reports a refusal under its field and keeps what was typed.
import Button from '@justanarthur/modo-ui/components/actions/button'
import Checkbox from '@justanarthur/modo-ui/components/inputs/checkbox'
import Field from '@justanarthur/modo-ui/components/inputs/field'
import Input from '@justanarthur/modo-ui/components/inputs/input'
import Textarea from '@justanarthur/modo-ui/components/inputs/textarea'
import { useIcon } from '@justanarthur/modo-ui/lib/icon-context'
import { cn } from '@justanarthur/modo-ui/lib/utils'
import { type ReactNode, useActionState, useEffect, useState } from 'react'
import type { FormResult } from '../../actions.ts'
import { Submit } from '../../_ui/submit.tsx'

type Action = (previous: FormResult, form: FormData) => Promise<FormResult>

function Saved({ result, children = 'Saved.' }: { result: FormResult; children?: ReactNode }) {
  if (!result.saved) return null
  return (
    <span role="status" className="text-caption text-success-strong">
      {children}
    </span>
  )
}

export function RenameForm({ name, action }: { name: string; action: Action }) {
  const [result, run] = useActionState(action, {})
  return (
    <form action={run} className="flex flex-col gap-2">
      <Field invalid={Boolean(result.error)}>
        <Field.Label>Business name</Field.Label>
        <div className="flex gap-2">
          <Input variant="bordered" name="name" defaultValue={name} required maxLength={100} className="min-w-0 flex-1" />
          <Submit variant="secondary">Rename</Submit>
        </div>
        {result.error && <Field.Error>{result.error}</Field.Error>}
      </Field>
      <Saved result={result} />
    </form>
  )
}

export interface PackChoice {
  id: string
  title: string
  description?: string
  items: number
}

/** The built-in packs, each on or off with what it checks; on by default. */
export function PacksForm({
  packs,
  adopted,
  action,
  submitLabel = 'Save standards',
}: {
  packs: PackChoice[]
  adopted: string[]
  action: Action
  submitLabel?: string
}) {
  const [result, run] = useActionState(action, {})
  const [on, setOn] = useState(() => new Set(adopted))
  const items = packs.filter(pack => on.has(pack.id)).reduce((sum, pack) => sum + pack.items, 0)
  const set = (id: string, checked: boolean) =>
    setOn(current => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  return (
    <form action={run} className="flex flex-col gap-3">
      <fieldset className="m-0 flex min-w-0 flex-col border-0 p-0">
        <legend className="sr-only">Built-in packs</legend>
        <div className="flex flex-wrap items-center justify-between gap-2 border-border border-b pb-1">
          <Checkbox
            label="All built-in packs"
            size="compact"
            checked={on.size === packs.length ? true : on.size ? 'indeterminate' : false}
            onCheckedChange={checked => setOn(new Set(checked ? packs.map(pack => pack.id) : []))}
          />
          <span className="text-caption tabular-nums text-muted-foreground" aria-live="polite">
            {on.size} of {packs.length} packs · {items} items
          </span>
        </div>
        <ul className="m-0 flex list-none flex-col p-0">
          {packs.map(pack => (
            <li key={pack.id} className="flex flex-col border-border border-b py-1 last:border-b-0">
              <div className="flex items-center gap-2">
                <Checkbox
                  name="pack"
                  value={pack.id}
                  label={pack.title}
                  size="compact"
                  checked={on.has(pack.id)}
                  onCheckedChange={checked => set(pack.id, checked)}
                  aria-describedby={pack.description ? `pack-${pack.id}` : undefined}
                  className="min-w-0 flex-1"
                />
                <span className="shrink-0 text-caption tabular-nums text-muted-foreground">{pack.items} items</span>
              </div>
              {pack.description && (
                <p id={`pack-${pack.id}`} className="m-0 line-clamp-2 pb-1 pl-8 text-caption text-muted-foreground" title={pack.description}>
                  {pack.description}
                </p>
              )}
            </li>
          ))}
        </ul>
      </fieldset>
      {(result.error || on.size === 0) && (
        <p role="alert" className="text-caption weight-medium text-destructive-strong">
          {result.error ?? 'Pick at least one pack.'}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <Saved result={result} />
        <Submit size="compact" disabled={on.size === 0}>
          {submitLabel}
        </Submit>
      </div>
    </form>
  )
}

/** Pack sources (third-party packs by git URL) are the next release's: the field is here, off, so the step reads whole. */
export function PackSourcesSoon() {
  return (
    <Field disabled>
      <Field.Label>Add a pack source</Field.Label>
      <Input variant="bordered" placeholder="owner/repo or a git URL" disabled />
      <Field.Description>Third-party packs by git URL, private ones through the GitHub App, come in the next release.</Field.Description>
    </Field>
  )
}

export interface Website {
  id: string
  url: string
  name: string
  /** Its own bound server actions: a client component can't be handed a function that makes them. */
  save: Action
  remove: () => Promise<void>
}

function WebsiteRow({ site: { save, remove, ...site } }: { site: Website }) {
  const [result, run] = useActionState(save, {})
  const Trash = useIcon('x')
  return (
    <li className="flex flex-col gap-1">
      <form action={run} className="flex gap-2">
        <Field invalid={Boolean(result.error)} className="min-w-0 flex-1">
          <Field.Label visuallyHidden>URL of {site.name}</Field.Label>
          <Input variant="bordered" size="compact" name="url" defaultValue={site.url} required inputMode="url" />
          {result.error && <Field.Error>{result.error}</Field.Error>}
        </Field>
        <Submit variant="secondary" size="compact">
          Save
        </Submit>
        <Button variant="ghost" size="icon-compact" aria-label={`Remove ${site.name}`} formAction={remove} formNoValidate type="submit">
          <Trash />
        </Button>
      </form>
    </li>
  )
}

/** The business's websites: each one's URL to change or remove, a new one, and the repos' homepages offered. */
export function WebsitesForm({ sites, suggested, add }: { sites: Website[]; suggested: string[]; add: Action }) {
  const [result, run] = useActionState(add, {})
  const [url, setUrl] = useState('')
  const Plus = useIcon('plus')
  // An added site joins the list above; the field empties for the next one.
  useEffect(() => {
    if (result.saved) setUrl('')
  }, [result])
  return (
    <div className="flex flex-col gap-3">
      {sites.length > 0 && (
        <ul aria-label="Websites" className="m-0 flex list-none flex-col gap-2 p-0">
          {sites.map(site => (
            <WebsiteRow key={site.id} site={site} />
          ))}
        </ul>
      )}
      <form action={run} className="flex flex-col gap-2">
        <Field invalid={Boolean(result.error)}>
          <Field.Label>{sites.length ? 'Another website' : 'Website URL'}</Field.Label>
          <div className="flex gap-2">
            <Input
              variant="bordered"
              size="compact"
              name="url"
              required
              inputMode="url"
              placeholder="https://example.com"
              value={url}
              onValueChange={setUrl}
              className="min-w-0 flex-1"
            />
            <Submit variant="secondary" size="compact" leadingIcon={Plus}>
              Add website
            </Submit>
          </div>
          {result.error ? (
            <Field.Error>{result.error}</Field.Error>
          ) : (
            <Field.Description>Production, or a public preview. Checks visit it from the web.</Field.Description>
          )}
        </Field>
        {suggested.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-caption text-muted-foreground">From your repos:</span>
            {suggested.map(site => (
              <Button key={site} type="button" variant="tertiary" size="compact" onClick={() => setUrl(site)}>
                {site.replace(/^https?:\/\//, '')}
              </Button>
            ))}
          </div>
        )}
      </form>
    </div>
  )
}

/** The business context: what the business is, in markdown, for checks that judge and for Fix runs. */
export function ContextForm({ context, max, action }: { context: string; max: number; action: Action }) {
  const [result, run] = useActionState(action, {})
  const [text, setText] = useState(context)
  return (
    <form action={run} className="flex flex-col gap-2">
      <Field invalid={Boolean(result.error)}>
        <Field.Label>Business context</Field.Label>
        <Textarea
          variant="bordered"
          name="context"
          value={text}
          onValueChange={setText}
          minRows={3}
          maxRows={12}
          maxLength={max}
          placeholder="Who the business serves, what it sells, its languages and markets. Markdown."
        />
        {result.error ? (
          <Field.Error>{result.error}</Field.Error>
        ) : (
          <Field.Description>
            Read by checks that judge content and by Fix runs.{' '}
            <span className={cn('tabular-nums', text.length > max * 0.9 && 'text-foreground')}>
              {text.length.toLocaleString('en')} / {max.toLocaleString('en')}
            </span>
          </Field.Description>
        )}
      </Field>
      <div className="flex items-center justify-end gap-3">
        <Saved result={result} />
        <Submit variant="secondary" size="compact" disabled={text.trim() === context.trim()}>
          Save context
        </Submit>
      </div>
    </form>
  )
}
