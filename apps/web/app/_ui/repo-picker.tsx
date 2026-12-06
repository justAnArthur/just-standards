'use client'
// Step 3 for one business: its name, and which of the repos its installation grants are its assets. Filter, all or
// none, and a count; private and archived repos say so. Every row submits, filtered out or not.
import Badge from '@justanarthur/modo-ui/components/data-display/badge'
import Checkbox from '@justanarthur/modo-ui/components/inputs/checkbox'
import Field from '@justanarthur/modo-ui/components/inputs/field'
import Input from '@justanarthur/modo-ui/components/inputs/input'
import { useShape } from '@justanarthur/modo-ui/lib/shape-context'
import { cn } from '@justanarthur/modo-ui/lib/utils'
import { useId, useState } from 'react'
import { LinkButton } from './link-button.tsx'
import { Submit } from './submit.tsx'

export interface PickableRepo {
  id: number
  fullName: string
  private: boolean
  archived: boolean
  picked: boolean
}

interface RepoPickerProps {
  slug: string
  name: string
  account: string
  repos: PickableRepo[]
  /** Where to change which repos the installation grants, on GitHub. */
  manage?: string
  action: (form: FormData) => void
}

/** Filters show this many repos before asking to narrow down. */
const FILTER_FROM = 6

export function RepoPicker({ slug, name, account, repos, manage, action }: RepoPickerProps) {
  const shape = useShape()
  const id = useId()
  const [picked, setPicked] = useState(() => new Set(repos.filter(repo => repo.picked).map(repo => repo.id)))
  const [query, setQuery] = useState('')
  const shown = repos.filter(repo => repo.fullName.toLowerCase().includes(query.trim().toLowerCase()))
  const shownPicked = shown.filter(repo => picked.has(repo.id)).length
  const all = shown.length > 0 && shownPicked === shown.length
  const toggle = (repo: number, on: boolean) =>
    setPicked(current => {
      const next = new Set(current)
      if (on) next.add(repo)
      else next.delete(repo)
      return next
    })
  const toggleShown = (on: boolean) =>
    setPicked(current => {
      const next = new Set(current)
      for (const repo of shown)
        if (on) next.add(repo.id)
        else next.delete(repo.id)
      return next
    })

  return (
    <section id={slug} aria-labelledby={`${id}-title`} className={cn('flex flex-col gap-4 border border-border bg-card p-4', shape.container)}>
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${id}-title`} className="text-subtitle text-foreground">
          @{account}
        </h2>
        <span className="text-caption tabular-nums text-muted-foreground" aria-live="polite">
          {picked.size} of {repos.length} picked
        </span>
      </header>
      <form action={action} className="flex flex-col gap-4">
        <Field>
          <Field.Label>Business name</Field.Label>
          <Input variant="bordered" name="name" defaultValue={name} required maxLength={100} autoComplete="organization" />
          <Field.Description>What you call it here; the address stays /b/{slug}.</Field.Description>
        </Field>

        {repos.length === 0 ? (
          <div className="flex flex-col items-start gap-2 rounded-box bg-muted p-3">
            <p className="text-body text-foreground">The installation grants no repos yet.</p>
            <p className="text-caption text-muted-foreground">Give the App access to some repos on GitHub, then come back to this page.</p>
            {manage && (
              <LinkButton href={manage} external variant="tertiary" size="compact" trailingIcon="arrow-right">
                Change access on GitHub
              </LinkButton>
            )}
          </div>
        ) : (
          <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0">
            <legend className="mb-2 text-body weight-medium text-foreground">Repos</legend>
            {repos.length >= FILTER_FROM && (
              <Field>
                <Field.Label visuallyHidden>Filter repos</Field.Label>
                <Input variant="bordered" type="search" size="compact" placeholder="Filter repos" value={query} onValueChange={setQuery} />
              </Field>
            )}
            <div className="flex items-center justify-between gap-2 border-border border-b pb-1">
              <Checkbox
                label={query ? `All ${shown.length} shown` : 'All repos'}
                checked={all ? true : shownPicked > 0 ? 'indeterminate' : false}
                onCheckedChange={toggleShown}
                disabled={shown.length === 0}
                size="compact"
              />
            </div>
            <ul className="m-0 flex list-none flex-col p-0">
              {repos.map(repo => (
                <li key={repo.id} hidden={!shown.includes(repo)} className="flex flex-wrap items-center gap-x-2">
                  <Checkbox
                    name="repo"
                    value={String(repo.id)}
                    label={repo.fullName}
                    checked={picked.has(repo.id)}
                    onCheckedChange={on => toggle(repo.id, on)}
                    size="compact"
                    className="h-auto min-h-7 min-w-0 flex-1 py-1"
                  />
                  {repo.private && (
                    <Badge variant="outline" size="compact">
                      Private
                    </Badge>
                  )}
                  {repo.archived && (
                    <Badge variant="outline" size="compact" title="Archived on GitHub">
                      Archived
                    </Badge>
                  )}
                </li>
              ))}
            </ul>
            {shown.length === 0 && <p className="text-caption text-muted-foreground">No repo matches “{query}”.</p>}
          </fieldset>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-caption text-muted-foreground">Websites come in a later step.</span>
          <Submit size="compact">Save and continue</Submit>
        </div>
      </form>
    </section>
  )
}
