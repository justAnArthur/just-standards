// The Packs screen's rows: every pack the business can follow, in the standards forms' groups (built-in ones by kind,
// then one per pack source), each with its version, items, whether the business follows it, and its coverage.
import CoverageMeter from '@justanarthur/modo-ui-standards/components/status/coverage-meter'
import { cn } from '@justanarthur/modo-ui/lib/utils'
import Link from 'next/link'

export type Following = 'default' | 'default-unused' | 'some-assets' | 'not-followed'

export const FOLLOWING: Record<Following, string> = {
  default: 'By default',
  'default-unused': 'By default, on no asset',
  'some-assets': 'On some assets',
  'not-followed': 'Not followed',
}

export interface PackRow {
  id: string
  title: string
  description?: string
  version: number
  items: number
  following: Following
  /** The passing share of its checked cells; undefined before any of them is checked. */
  coverage?: number | null
}

export interface RowGroup {
  id: string
  title: string
  /** A pack source's repo and the commit its packs were read at. */
  source?: { repo: string; sha: string }
  packs: PackRow[]
}

// Title, version, items, following, coverage: one grid for the heads and the rows, once the list is wide enough (it
// narrows when the side pane opens, so it asks its own width, not the screen's).
const COLUMNS = '@2xl:grid @2xl:grid-cols-[minmax(0,1fr)_3.5rem_4.5rem_10rem_6rem] @2xl:items-center @2xl:gap-x-3'

export function PackRows({ groups, active }: { groups: RowGroup[]; active?: string }) {
  return (
    <div className="flex flex-col gap-6">
      {groups.map(group => {
        const heading = `packs-${group.id}`
        return (
          <section key={group.id} aria-labelledby={heading} className="flex flex-col gap-2">
            <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 id={heading} className="m-0 min-w-0 truncate text-subtitle text-foreground">
                {group.title}
              </h2>
              {group.source ? (
                <span className="flex items-baseline gap-2 text-caption text-muted-foreground">
                  Pack source at
                  <a
                    href={`https://github.com/${group.source.repo}/tree/${group.source.sha}`}
                    aria-label={`${group.source.repo} at ${group.source.sha.slice(0, 7)} on GitHub`}
                    className="rounded-glyph font-mono text-foreground underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-focus-ring"
                  >
                    @{group.source.sha.slice(0, 7)}
                  </a>
                </span>
              ) : (
                <span className="text-caption text-muted-foreground">Built in</span>
              )}
            </header>
            <div className="@container rounded-xl border border-border">
              <div aria-hidden className={cn(COLUMNS, 'hidden border-border border-b px-4 py-2 text-caption text-muted-foreground')}>
                <span>Pack</span>
                <span>Version</span>
                <span>Items</span>
                <span>Followed</span>
                <span>Coverage</span>
              </div>
              <ul aria-labelledby={heading} className="m-0 flex list-none flex-col p-0">
                {group.packs.map(pack => (
                  <PackItem key={pack.id} pack={pack} active={active === pack.id} />
                ))}
              </ul>
            </div>
          </section>
        )
      })}
    </div>
  )
}

function PackItem({ pack, active }: { pack: PackRow; active: boolean }) {
  const followed = pack.following === 'default' || pack.following === 'some-assets'
  return (
    <li
      className={cn(
        COLUMNS,
        'group relative flex flex-col gap-1 border-border border-b px-4 py-3 last:border-b-0 hover:bg-hover',
        active && 'bg-active [&_.text-muted-foreground]:text-foreground',
      )}
    >
      <span className="flex min-w-0 flex-col">
        {/* The title's link covers the row: a press anywhere on it opens the pack. */}
        <Link
          href={`?pack=${encodeURIComponent(pack.id)}`}
          scroll={false}
          aria-current={active || undefined}
          className="truncate rounded-glyph text-body weight-medium text-foreground outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-focus-ring focus-visible:after:ring-inset"
        >
          {pack.title}
        </Link>
        {pack.description && <span className="line-clamp-2 text-caption text-muted-foreground group-hover:text-foreground">{pack.description}</span>}
      </span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground group-hover:text-foreground @2xl:contents">
        <span className="tabular-nums">v{pack.version}</span>
        <span className="tabular-nums">
          {pack.items} {pack.items === 1 ? 'item' : 'items'}
        </span>
        <span className={followed ? 'text-foreground' : undefined}>{FOLLOWING[pack.following]}</span>
        {pack.coverage === undefined ? (
          <span>Not checked</span>
        ) : (
          <CoverageMeter value={pack.coverage} label={`${pack.title} coverage`} className="text-body" />
        )}
      </span>
    </li>
  )
}
