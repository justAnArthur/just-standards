'use client'
// The business's own forms, shared by its setup steps and its Edit pane: name, websites, context. Each submits
// through useAction: a refusal shows under its field and what was typed stays.
import Button from '@justanarthur/modo-ui/components/actions/button'
import Field from '@justanarthur/modo-ui/components/inputs/field'
import Input from '@justanarthur/modo-ui/components/inputs/input'
import Textarea from '@justanarthur/modo-ui/components/inputs/textarea'
import { useIcon } from '@justanarthur/modo-ui/lib/icon-context'
import { cn } from '@justanarthur/modo-ui/lib/utils'
import { useState } from 'react'
import type { FormResult } from '../../actions.ts'
import { Submit } from '../../_ui/submit.tsx'
import { type FormAction, useAction } from '../../_ui/use-action.ts'

/** A live region that is always there, so its message is announced when it appears. */
export function Saved({ result, children = 'Saved.' }: { result: FormResult; children?: string }) {
  return (
    <span role="status" className="text-caption text-success-strong">
      {result.saved ? children : ''}
    </span>
  )
}

export function RenameForm({ name, action }: { name: string; action: FormAction }) {
  const { result, pending, onSubmit, touched } = useAction(action)
  const [value, setValue] = useState(name)
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <Field invalid={Boolean(result.error)}>
        <Field.Label>Business name</Field.Label>
        <div className="flex gap-2">
          <Input
            variant="bordered"
            name="name"
            value={value}
            onValueChange={next => {
              setValue(next)
              touched()
            }}
            required
            maxLength={100}
            className="min-w-0 flex-1"
          />
          <Submit variant="secondary" pending={pending}>
            Rename
          </Submit>
        </div>
        {result.error && <Field.Error>{result.error}</Field.Error>}
      </Field>
      <Saved result={result} />
    </form>
  )
}

export interface Website {
  id: string
  url: string
  name: string
  /** Whether it has a firewall bypass secret: a new URL removes it. */
  bypassSet?: boolean
  /** Its own bound server actions: a client component can't be handed a function that makes them. */
  save: FormAction
  remove: () => Promise<void>
}

export function WebsiteRow({ site: { save, remove, ...site } }: { site: Website }) {
  const { result, pending, onSubmit, touched } = useAction(save)
  const [url, setUrl] = useState(site.url)
  const [removing, setRemoving] = useState(false)
  const X = useIcon('x')
  return (
    <form onSubmit={onSubmit} className="flex min-w-0 flex-1 gap-2">
      <Field invalid={Boolean(result.error)} className="min-w-0 flex-1">
        <Field.Label visuallyHidden>URL of {site.name}</Field.Label>
        <Input
          variant="bordered"
          size="compact"
          name="url"
          value={url}
          onValueChange={next => {
            setUrl(next)
            touched()
          }}
          required
          inputMode="url"
        />
        {result.error && <Field.Error>{result.error}</Field.Error>}
        {site.bypassSet && url !== site.url && <Field.Description>A new URL removes its firewall bypass secret: set one for the new host.</Field.Description>}
      </Field>
      {url !== site.url && (
        <Submit variant="secondary" size="compact" pending={pending}>
          Save
        </Submit>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-compact"
        aria-label={`Remove ${site.name}`}
        loading={removing}
        onClick={async () => {
          setRemoving(true)
          await remove().finally(() => setRemoving(false))
        }}
      >
        <X />
      </Button>
    </form>
  )
}

/** A repo's app folder: in a monorepo, the folder its checks look in (`frontend/apps/www`); empty for the whole repo. */
export function AppFolderForm({ repo, appDir, save }: { repo: string; appDir: string; save: FormAction }) {
  const { result, pending, onSubmit, touched } = useAction(save)
  const [value, setValue] = useState(appDir)
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-1">
      <Field invalid={Boolean(result.error)}>
        <Field.Label>App folder</Field.Label>
        <div className="flex gap-2">
          <Input
            variant="bordered"
            size="compact"
            name="appDir"
            value={value}
            onValueChange={next => {
              setValue(next)
              touched()
            }}
            placeholder="the whole repo"
            maxLength={200}
            spellCheck={false}
            aria-describedby={`app-folder-${repo}`}
            className="min-w-0 flex-1 font-mono"
          />
          {value !== appDir && (
            <Submit variant="secondary" size="compact" pending={pending}>
              Save
            </Submit>
          )}
        </div>
        {result.error && <Field.Error>{result.error}</Field.Error>}
      </Field>
      <p id={`app-folder-${repo}`} className="m-0 text-caption text-muted-foreground">
        In a monorepo, the folder of the app its checks look at, like frontend/apps/www. Leave it empty to check the whole repo.
      </p>
      <Saved result={result} />
    </form>
  )
}

/** A secret Vercel's automation bypass takes: 32 letters and digits, from the browser's own random source. */
function generatedSecret() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  // 62 letters: bytes past 247 would favour the first few, so they're drawn again
  return Array.from(bytes, byte => {
    let value = byte
    while (value >= 248) value = crypto.getRandomValues(new Uint8Array(1))[0]!
    return alphabet[value % 62]
  }).join('')
}

/**
 * A website's firewall bypass secret: set or replaced by an owner or an admin of the business's repo, never shown again once saved (the page only knows
 * whether it is set). A generated one is shown until it is saved, so it can be copied into the site's firewall.
 */
export function BypassSecretForm({
  site,
  set,
  manage,
  save,
  clear,
}: {
  site: string
  set: boolean
  manage: boolean
  save: FormAction
  clear: () => Promise<FormResult>
}) {
  const { result, pending, onSubmit, touched } = useAction(save)
  const [value, setValue] = useState('')
  const [shown, setShown] = useState(false)
  const [last, setLast] = useState(result)
  const [removing, setRemoving] = useState(false)
  const [removed, setRemoved] = useState<FormResult>({})
  // saved: the field empties, and the secret is not on the page any more
  if (last !== result) {
    setLast(result)
    if (result.saved) {
      setValue('')
      setShown(false)
    }
  }
  const id = `bypass-${site.replace(/[^\w-]/g, '-')}`
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-1" aria-label={`Firewall bypass secret of ${site}`}>
      <Field invalid={Boolean(result.error ?? removed.error)}>
        <Field.Label>Firewall bypass secret</Field.Label>
        <p className="m-0 text-caption text-muted-foreground" id={`${id}-state`}>
          {set ? 'Set. It is never shown again: enter a new one to replace it.' : 'Not set: its checks go out without one.'}
        </p>
        {manage && (
          <div className="flex flex-wrap gap-2">
            <Input
              variant="bordered"
              size="compact"
              name="secret"
              type={shown ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              value={value}
              onValueChange={next => {
                setValue(next)
                touched()
              }}
              placeholder={set ? 'a new secret' : 'the secret'}
              aria-describedby={`${id}-state ${id}-help`}
              className="min-w-0 flex-1 font-mono"
            />
            <Button
              type="button"
              variant="tertiary"
              size="compact"
              onClick={() => {
                setValue(generatedSecret())
                setShown(true)
                touched()
              }}
            >
              Generate
            </Button>
            {value && (
              <Submit variant="secondary" size="compact" pending={pending}>
                Save
              </Submit>
            )}
            {set && !value && (
              <Button
                type="button"
                variant="ghost"
                size="compact"
                loading={removing}
                onClick={async () => {
                  setRemoving(true)
                  setRemoved(await clear().finally(() => setRemoving(false)))
                }}
              >
                Remove
              </Button>
            )}
          </div>
        )}
        {(result.error ?? removed.error) && <Field.Error>{result.error ?? removed.error}</Field.Error>}
      </Field>
      <p id={`${id}-help`} className="m-0 text-caption text-muted-foreground">
        {manage ? '' : 'Only an owner of the account, or an admin of its repo, sets it. '}Its checks send it as x-standards-check and x-vercel-protection-bypass
        to {site} only. Give the site a firewall rule that skips challenges for that header with this value; on Vercel, set the project’s Protection Bypass for
        Automation to it (exactly 32 characters, as Generate makes).
      </p>
      <Saved result={result} />
    </form>
  )
}

/** A new website: for one repo (its project), or for the business. The repos' homepages are offered. */
export function AddWebsite({ add, suggested, label = 'Website URL', compact }: { add: FormAction; suggested: string[]; label?: string; compact?: boolean }) {
  const { result, pending, onSubmit, touched } = useAction(add)
  const [url, setUrl] = useState('')
  const [last, setLast] = useState(result)
  const Plus = useIcon('plus')
  // An added site joins the list above; the field empties for the next one.
  if (last !== result) {
    setLast(result)
    if (result.saved) setUrl('')
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <Field invalid={Boolean(result.error)}>
        <Field.Label className={cn(compact && 'sr-only')}>{label}</Field.Label>
        <div className="flex gap-2">
          <Input
            variant="bordered"
            size="compact"
            name="url"
            required
            inputMode="url"
            placeholder="https://example.com"
            value={url}
            onValueChange={next => {
              setUrl(next)
              touched()
            }}
            className="min-w-0 flex-1"
          />
          <Submit variant="secondary" size="compact" leadingIcon={Plus} pending={pending}>
            Add website
          </Submit>
        </div>
        {result.error && <Field.Error>{result.error}</Field.Error>}
      </Field>
      {suggested.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-caption text-muted-foreground">Its homepage:</span>
          {suggested.map(site => (
            <Button key={site} type="button" variant="tertiary" size="compact" onClick={() => setUrl(site)}>
              {site.replace(/^https?:\/\//, '')}
            </Button>
          ))}
        </div>
      )}
    </form>
  )
}

/** The business context: what the business is, in markdown, for checks that judge and for Fix runs. */
export function ContextForm({ context, max, action }: { context: string; max: number; action: FormAction }) {
  const { result, pending, onSubmit, touched } = useAction(action)
  const [text, setText] = useState(context)
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2">
      <Field invalid={Boolean(result.error)}>
        <Field.Label>Business context</Field.Label>
        <Textarea
          variant="bordered"
          name="context"
          value={text}
          onValueChange={next => {
            setText(next)
            touched()
          }}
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
        <Submit variant="secondary" size="compact" disabled={text.trim() === context.trim()} pending={pending}>
          Save context
        </Submit>
      </div>
    </form>
  )
}
