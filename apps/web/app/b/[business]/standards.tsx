'use client'
// Standards, nested: the pack sources, the business's default packs in groups, and each asset's own switches over
// them (a pack or a single item on or off), with what is inherited and what is changed here.
import Button from '@justanarthur/modo-ui/components/actions/button'
import Accordion from '@justanarthur/modo-ui/components/containers/accordion'
import Badge from '@justanarthur/modo-ui/components/data-display/badge'
import Checkbox from '@justanarthur/modo-ui/components/inputs/checkbox'
import Field from '@justanarthur/modo-ui/components/inputs/field'
import Input from '@justanarthur/modo-ui/components/inputs/input'
import Switch from '@justanarthur/modo-ui/components/inputs/switch'
import { useIcon } from '@justanarthur/modo-ui/lib/icon-context'
import { cn } from '@justanarthur/modo-ui/lib/utils'
import { type ReactNode, startTransition, useId, useState } from 'react'
import type { FormResult } from '../../actions.ts'
import { Submit } from '../../_ui/submit.tsx'
import { type FormAction, useAction } from '../../_ui/use-action.ts'
import { Saved } from './forms.tsx'
import type { PackGroup, PackView } from './standards-view.ts'
import { usePaneHref } from './panes.tsx'
import Link from 'next/link'

/** A checkbox row that grows with a label wrapping on a narrow screen, instead of spilling over the next row. */
const WRAP = 'h-auto min-h-7 py-1'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Opens an item's pane: what it asks, why, its sources and recipe. */
function AboutItem({ itemKey, title }: { itemKey: string; title: string }) {
  const href = usePaneHref()
  const Info = useIcon('info')
  return (
    <Link
      href={href('item', itemKey)}
      scroll={false}
      aria-label={`About ${title}`}
      title={`About ${title}`}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-focus-ring"
    >
      <Info size={14} aria-hidden />
    </Link>
  )
}

/** A pack's items, shown on demand under its row. */
function ItemsToggle({ open, onToggle, controls, of, children }: { open: boolean; onToggle: () => void; controls: string; of: string; children: ReactNode }) {
  const Chevron = useIcon('chevron-right')
  return (
    <Button
      type="button"
      variant="ghost"
      size="compact"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      trailingIcon={Chevron}
      className={cn('[&_svg]:transition-transform', open && '[&_svg]:rotate-90')}
    >
      {children}
      <span className="sr-only"> of {of}</span>
    </Button>
  )
}

function GroupHeading({ group, on, total }: { group: PackGroup; on: number; total: number }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="truncate text-body weight-medium text-foreground">{group.title}</span>
      {group.source && (
        <Badge variant="outline" size="compact">
          Pack source
        </Badge>
      )}
      <span className="ml-auto shrink-0 pr-2 text-caption tabular-nums text-muted-foreground">
        {on} of {plural(total, 'pack')}
      </span>
    </span>
  )
}

/** The business's default packs, grouped: every asset inherits them. */
export function DefaultsForm({
  groups,
  defaults,
  action,
  submitLabel = 'Save standards',
}: {
  groups: PackGroup[]
  defaults: string[]
  action: FormAction
  submitLabel?: string
}) {
  const { result, pending, onSubmit, touched } = useAction(action)
  const [on, setOn] = useState(() => new Set(defaults))
  const [shown, setShown] = useState<string>()
  const id = useId()
  const all = groups.flatMap(group => group.packs)
  const items = all.filter(pack => on.has(pack.id)).reduce((sum, pack) => sum + pack.items.length, 0)
  const set = (ids: string[], checked: boolean) => {
    touched()
    setOn(current => {
      const next = new Set(current)
      for (const pack of ids)
        if (checked) next.add(pack)
        else next.delete(pack)
      return next
    })
  }
  const tri = (ids: string[]) => {
    const n = ids.filter(pack => on.has(pack)).length
    return n === ids.length ? true : n ? ('indeterminate' as const) : false
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      {[...on].map(pack => (
        <input key={pack} type="hidden" name="pack" value={pack} />
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Checkbox
          label="Every pack"
          size="compact"
          checked={tri(all.map(pack => pack.id))}
          onCheckedChange={checked =>
            set(
              all.map(pack => pack.id),
              checked,
            )
          }
        />
        <span className="text-caption tabular-nums text-muted-foreground" aria-live="polite">
          {on.size} of {plural(all.length, 'pack')} · {items} items
        </span>
      </div>
      <Accordion type="multiple" defaultValue={groups.slice(0, 1).map(group => group.id)} className="rounded-xl border border-border">
        {groups.map(group => {
          const ids = group.packs.map(pack => pack.id)
          return (
            <Accordion.Item key={group.id} value={group.id}>
              <Accordion.Trigger weightShift={false}>
                <GroupHeading group={group} on={ids.filter(pack => on.has(pack)).length} total={ids.length} />
              </Accordion.Trigger>
              <Accordion.Content>
                <div className="flex flex-col px-2 pb-2">
                  <Checkbox label={`All of ${group.title}`} size="compact" checked={tri(ids)} onCheckedChange={checked => set(ids, checked)} />
                  <ul className="m-0 flex list-none flex-col border-border border-t p-0">
                    {group.packs.map(pack => {
                      const listId = `${id}-${pack.id}`
                      return (
                        <li key={pack.id} className="flex flex-col border-border border-b py-1 last:border-b-0">
                          <div className="flex flex-wrap items-center gap-x-2">
                            <Checkbox
                              label={pack.title}
                              size="compact"
                              checked={on.has(pack.id)}
                              onCheckedChange={checked => set([pack.id], checked)}
                              aria-describedby={pack.description ? `${listId}-d` : undefined}
                              className={cn(WRAP, 'min-w-0 flex-1')}
                            />
                            <ItemsToggle
                              open={shown === pack.id}
                              onToggle={() => setShown(shown === pack.id ? undefined : pack.id)}
                              controls={listId}
                              of={pack.title}
                            >
                              {plural(pack.items.length, 'item')}
                            </ItemsToggle>
                          </div>
                          {pack.description && (
                            <p id={`${listId}-d`} className="m-0 line-clamp-2 pb-1 pl-8 text-caption text-muted-foreground" title={pack.description}>
                              {pack.description}
                            </p>
                          )}
                          <ul id={listId} hidden={shown !== pack.id} className="m-0 list-none py-1 pl-8">
                            {pack.items.map(item => (
                              <li key={item.key} className="flex items-center gap-2 py-0.5 text-caption">
                                <AboutItem itemKey={item.key} title={item.title} />
                                <span className="text-foreground">{item.title}</span>
                                <span className="text-muted-foreground">
                                  {item.severity} · {item.appliesTo.join(', ')}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              </Accordion.Content>
            </Accordion.Item>
          )
        })}
      </Accordion>
      {(result.error || on.size === 0) && (
        <p role="alert" className="m-0 text-caption weight-medium text-destructive-strong">
          {result.error ?? 'Pick at least one pack.'}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <Saved result={result} />
        <Submit size="compact" disabled={on.size === 0} pending={pending}>
          {submitLabel}
        </Submit>
      </div>
    </form>
  )
}

export interface SourceView {
  id: string
  repo: string
  sha: string
  private: boolean
  trusted: boolean
  packs: number
  items: number
  readAt: string
  refresh: () => Promise<FormResult>
  remove: () => Promise<FormResult>
  /** Missing when the user may not trust it: only an owner of the business, or an admin of its repo, can. */
  trust?: (trusted: boolean) => Promise<FormResult>
}

function SourceRow({ source }: { source: SourceView }) {
  const { trust } = source
  const [busy, setBusy] = useState<'refresh' | 'remove' | 'trust'>()
  const [error, setError] = useState<string>()
  const run = (what: 'refresh' | 'remove' | 'trust', work: () => Promise<FormResult>) => {
    setBusy(what)
    setError(undefined)
    startTransition(async () => {
      const result = await work().catch(e => ({ error: e instanceof Error ? e.message : String(e) }))
      setBusy(undefined)
      if (result.error) setError(result.error)
    })
  }
  return (
    <li className="flex flex-col gap-2 border-border border-b py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <a
          href={`https://github.com/${source.repo}/tree/${source.sha}`}
          className="min-w-0 truncate text-body weight-medium text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground"
        >
          {source.repo}
        </a>
        {source.private && (
          <Badge variant="outline" size="compact">
            Private
          </Badge>
        )}
        <span className="font-mono text-caption text-muted-foreground" title={`Pinned to ${source.sha}`}>
          @{source.sha.slice(0, 7)}
        </span>
        <span className="ml-auto text-caption tabular-nums text-muted-foreground">
          {plural(source.packs, 'pack')} · {plural(source.items, 'item')}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Switch
          label="Trusted"
          size="compact"
          checked={source.trusted}
          disabled={!trust || busy === 'trust'}
          onCheckedChange={trusted => trust && run('trust', () => trust(trusted))}
        />
        <span className="min-w-0 flex-1 text-caption text-muted-foreground">
          {source.trusted ? 'Its checks get the run’s read-only repo token.' : 'Untrusted: a run with its packs gets no GitHub token.'}
          {!trust && ` Only an owner of the business, or an admin of ${source.repo}, can change it.`}
        </span>
        <Button type="button" variant="ghost" size="compact" loading={busy === 'refresh'} onClick={() => run('refresh', source.refresh)}>
          Read again
        </Button>
        <Button type="button" variant="ghost" size="compact" loading={busy === 'remove'} onClick={() => run('remove', source.remove)}>
          Remove
        </Button>
      </div>
      {error && (
        <p role="alert" className="m-0 text-caption text-destructive-strong">
          {error}
        </p>
      )}
    </li>
  )
}

/** Where the packs come from: built in, and the business's pack sources, each pinned to a commit. */
export function SourcesPanel({ builtin, sources, add }: { builtin: { packs: number; items: number }; sources: SourceView[]; add: FormAction }) {
  const { result, pending, onSubmit, touched } = useAction(add)
  const [repo, setRepo] = useState('')
  const [last, setLast] = useState(result)
  if (last !== result) {
    setLast(result)
    if (result.saved) setRepo('')
  }
  return (
    <section aria-label="Pack sources" className="flex flex-col gap-2 rounded-xl border border-border p-3">
      <h3 className="m-0 text-body weight-medium text-foreground">Pack sources</h3>
      <ul className="m-0 flex list-none flex-col p-0">
        <li className="flex flex-wrap items-center gap-2 border-border border-b py-2">
          <span className="text-body text-foreground">Built in</span>
          <span className="text-caption text-muted-foreground">ships with just-standards</span>
          <span className="ml-auto text-caption tabular-nums text-muted-foreground">
            {plural(builtin.packs, 'pack')} · {plural(builtin.items, 'item')}
          </span>
        </li>
        {sources.map(source => (
          <SourceRow key={source.id} source={source} />
        ))}
      </ul>
      <form onSubmit={onSubmit} className="flex flex-col gap-1">
        <Field invalid={Boolean(result.error)}>
          <Field.Label>Add a pack source</Field.Label>
          <div className="flex gap-2">
            <Input
              variant="bordered"
              size="compact"
              name="repo"
              required
              placeholder="owner/repo or its GitHub URL"
              value={repo}
              onValueChange={next => {
                setRepo(next)
                touched()
              }}
              className={cn(WRAP, 'min-w-0 flex-1')}
            />
            <Submit variant="secondary" size="compact" pending={pending}>
              Add source
            </Submit>
          </div>
          {result.error ? (
            <Field.Error>{result.error}</Field.Error>
          ) : (
            <Field.Description>
              A repo with packs/&lt;pack&gt;/pack.yml. Its packs are read as data and pinned to its latest commit; private ones through the GitHub App. Its
              check code only runs in the sandbox.
            </Field.Description>
          )}
        </Field>
        <Saved result={result}>Added.</Saved>
      </form>
    </section>
  )
}

const ORIGIN_BADGE = { 'on here': 'On here', 'off here': 'Off here' } as const

/** One asset's standards: the business's packs it inherits, and what it switches on or off here. */
export function AssetStandards({
  name,
  groups,
  defaults,
  overrides,
  cells,
  action,
}: {
  name: string
  groups: PackGroup[]
  defaults: string[]
  /** This asset's switches: pack ids and item keys. */
  overrides: Record<string, boolean>
  /** Each item's last cell state for this asset, if checked. */
  cells: Record<string, string>
  action: FormAction
}) {
  const { result, pending, onSubmit, touched } = useAction(action)
  const [mine, setMine] = useState(overrides)
  const [shown, setShown] = useState<string>()
  const id = useId()
  const fromDefault = new Set(defaults)
  const packOn = (pack: PackView) => mine[pack.id] ?? fromDefault.has(pack.id)
  const itemOn = (pack: PackView, key: string) => packOn(pack) && (mine[key] ?? true)
  const all = groups.flatMap(group => group.packs)
  const packsOn = all.filter(packOn)
  const itemsOn = packsOn.reduce((sum, pack) => sum + pack.items.filter(item => itemOn(pack, item.key)).length, 0)
  const itemsAll = packsOn.reduce((sum, pack) => sum + pack.items.length, 0)
  const changed = Object.keys(mine).filter(key => (key.includes('/') ? mine[key] === false : mine[key] !== fromDefault.has(key))).length
  const set = (key: string, on: boolean) => {
    touched()
    setMine(current => ({ ...current, [key]: on }))
  }
  const wanted = Object.entries(mine).map(([key, on]) => ({ key, on }))
  return (
    <Accordion type="single" collapsible className="rounded-xl border border-border">
      <Accordion.Item value="standards">
        <Accordion.Trigger weightShift={false}>
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
            <span className="text-body weight-medium text-foreground">Standards for {name}</span>
            <span className="text-caption tabular-nums text-muted-foreground">
              {plural(packsOn.length, 'pack')} · {itemsOn} of {plural(itemsAll, 'item')}
              {changed > 0 && ` · ${changed} changed here`}
            </span>
          </span>
        </Accordion.Trigger>
        <Accordion.Content>
          <form onSubmit={onSubmit} className="flex flex-col gap-3 px-3 pb-3">
            <input type="hidden" name="standards" value={JSON.stringify(wanted)} />
            {groups.map(group => (
              <fieldset key={group.id} className="m-0 flex min-w-0 flex-col border-0 p-0">
                <legend className="mb-1 flex w-full items-baseline gap-2 text-caption weight-medium text-muted-foreground">
                  {group.title}
                  <span className="weight-normal tabular-nums">
                    {group.packs.filter(packOn).length} of {group.packs.length}
                  </span>
                </legend>
                <ul className="m-0 flex list-none flex-col p-0">
                  {group.packs.map(pack => {
                    const on = packOn(pack)
                    const origin = mine[pack.id] === undefined || mine[pack.id] === fromDefault.has(pack.id) ? undefined : on ? 'on here' : 'off here'
                    const listId = `${id}-${pack.id}`
                    const offItems = pack.items.filter(item => mine[item.key] === false).length
                    return (
                      <li key={pack.id} className="flex flex-col border-border border-b py-0.5 last:border-b-0">
                        <div className="flex flex-wrap items-center gap-x-2">
                          <Checkbox
                            label={pack.title}
                            size="compact"
                            checked={on}
                            onCheckedChange={checked => set(pack.id, checked)}
                            className={cn(WRAP, 'min-w-0 flex-1')}
                          />
                          {origin ? (
                            <Badge variant="dot" color={origin === 'on here' ? 'blue' : 'amber'} size="compact">
                              {ORIGIN_BADGE[origin]}
                            </Badge>
                          ) : (
                            <span className="text-caption text-muted-foreground">{on ? 'Inherited' : 'Not followed'}</span>
                          )}
                          <ItemsToggle
                            open={shown === pack.id}
                            onToggle={() => setShown(shown === pack.id ? undefined : pack.id)}
                            controls={listId}
                            of={pack.title}
                          >
                            {on ? `${pack.items.length - offItems} of ${plural(pack.items.length, 'item')}` : plural(pack.items.length, 'item')}
                          </ItemsToggle>
                        </div>
                        <ul id={listId} hidden={shown !== pack.id} className="m-0 list-none py-1 pl-6">
                          {pack.items.map(item => {
                            const state = cells[item.key]
                            return (
                              <li key={item.key} className="flex flex-wrap items-center gap-x-2">
                                <Checkbox
                                  label={item.title}
                                  size="compact"
                                  checked={itemOn(pack, item.key)}
                                  disabled={!on}
                                  onCheckedChange={checked => set(item.key, checked)}
                                  className={cn(WRAP, 'min-w-0 flex-1')}
                                />
                                {on && mine[item.key] === false && (
                                  <Badge variant="dot" color="amber" size="compact">
                                    Off here
                                  </Badge>
                                )}
                                {state && <span className="text-caption text-muted-foreground">Last: {state}</span>}
                                <AboutItem itemKey={item.key} title={item.title} />
                              </li>
                            )
                          })}
                        </ul>
                      </li>
                    )
                  })}
                </ul>
              </fieldset>
            ))}
            {result.error && (
              <p role="alert" className="m-0 text-caption weight-medium text-destructive-strong">
                {result.error}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Saved result={result} />
              {changed > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="compact"
                  onClick={() => {
                    touched()
                    setMine({})
                  }}
                >
                  Back to the business’s packs
                </Button>
              )}
              <Submit size="compact" variant="secondary" pending={pending}>
                Save standards
              </Submit>
            </div>
          </form>
        </Accordion.Content>
      </Accordion.Item>
    </Accordion>
  )
}
