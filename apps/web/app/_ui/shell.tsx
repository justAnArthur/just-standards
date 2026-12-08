'use client'
// The signed-in window, as the desktop app drew it: modo-ui's DesktopShell with the inset Sidebar on the left (the
// businesses, the accounts, then setup), the title as a breadcrumb, the page's controls at its end, and a side pane on the right.
import Button from '@justanarthur/modo-ui/components/actions/button'
import Sidebar from '@justanarthur/modo-ui/components/navigation/sidebar'
import DesktopShell from '@justanarthur/modo-ui/blocks/desktop-shell'
import { useIcon } from '@justanarthur/modo-ui/lib/icon-context'
import { cn } from '@justanarthur/modo-ui/lib/utils'
import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { type ReactNode, useLayoutEffect, useState } from 'react'
import { signOut } from '../actions.ts'

/** Under this width the sidebar starts folded and folds again after each move: the page gets the screen. */
const NARROW = '(max-width: 767px)'

export interface ShellBusiness {
  slug: string
  name: string
  /** A line on its row: assets, or how far its setup is. */
  badge?: string
}

export interface ShellAccount {
  slug: string
  name: string
}

export interface Crumb {
  label: string
  href?: string
}

interface ShellProps {
  login: string
  /** The sidebar's businesses and accounts. */
  businesses: { businesses: ShellBusiness[]; accounts: ShellAccount[] }
  /** The breadcrumb in the title bar; the last one is this page. */
  crumbs: Crumb[]
  /** The page's own controls, at the title bar's end. */
  trailing?: ReactNode
  /** The side pane's content; the pane is open while there is some. */
  pane?: ReactNode
  paneLabel?: string
  /** Where closing the side pane goes: the page without it. */
  paneClose?: string
  /** The pane is a modal dialog: the page under it is inert until it closes. */
  paneModal?: boolean
  children: ReactNode
}

function Title({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="m-0 flex min-w-0 list-none items-center gap-1.5 p-0 text-body weight-medium text-muted-foreground">
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1
          return (
            // On a phone only the page's own crumb shows: the sidebar has the way back.
            <li key={crumb.label} className={cn('min-w-0 items-center gap-1.5', last ? 'flex' : 'hidden sm:flex')}>
              {index > 0 && (
                <span aria-hidden className={cn(last && 'hidden sm:inline')}>
                  ›
                </span>
              )}
              {crumb.href && !last ? (
                <Link
                  href={crumb.href}
                  className="shrink-0 rounded-glyph outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-focus-ring"
                >
                  {crumb.label}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className="truncate text-foreground">
                  {crumb.label}
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

function Nav({ login, businesses, accounts, route }: { login: string; businesses: ShellBusiness[]; accounts: ShellAccount[]; route: string }) {
  const Folder = useIcon('folder')
  const Home = useIcon('home')
  const Plus = useIcon('plus')
  const User = useIcon('user')
  const Users = useIcon('users')
  const Monitor = useIcon('monitor')
  const active = route.startsWith('/b/')
    ? `/b/${route.split('/')[2]}`
    : route.startsWith('/a/')
      ? `/a/${route.split('/')[2]}`
      : route.startsWith('/machines')
        ? '/machines'
        : route
  return (
    <Sidebar variant="inset" value={active}>
      <Sidebar.Content>
        <Sidebar.Group>
          <Sidebar.Menu>
            <Sidebar.MenuItem>
              <Sidebar.MenuButton icon={Home} value="/dashboard" render={<Link href="/dashboard" />}>
                All businesses
              </Sidebar.MenuButton>
            </Sidebar.MenuItem>
          </Sidebar.Menu>
        </Sidebar.Group>
        {businesses.length > 0 && (
          <Sidebar.Group>
            <Sidebar.GroupLabel className="text-muted-foreground">Your businesses</Sidebar.GroupLabel>
            <Sidebar.Menu>
              {businesses.map(business => (
                <Sidebar.MenuItem key={business.slug}>
                  <Sidebar.MenuButton icon={Folder} value={`/b/${business.slug}`} render={<Link href={`/b/${business.slug}`} />}>
                    {business.name}
                  </Sidebar.MenuButton>
                  {business.badge && <Sidebar.MenuBadge>{business.badge}</Sidebar.MenuBadge>}
                </Sidebar.MenuItem>
              ))}
            </Sidebar.Menu>
          </Sidebar.Group>
        )}
        {accounts.length > 0 && (
          <Sidebar.Group>
            <Sidebar.GroupLabel className="text-muted-foreground">Accounts</Sidebar.GroupLabel>
            <Sidebar.Menu>
              {accounts.map(account => (
                <Sidebar.MenuItem key={account.slug}>
                  <Sidebar.MenuButton icon={Users} value={`/a/${account.slug}`} render={<Link href={`/a/${account.slug}/settings`} />}>
                    {account.name}
                  </Sidebar.MenuButton>
                </Sidebar.MenuItem>
              ))}
            </Sidebar.Menu>
          </Sidebar.Group>
        )}
        <Sidebar.Group>
          <Sidebar.GroupLabel className="text-muted-foreground">GitHub</Sidebar.GroupLabel>
          <Sidebar.Menu>
            <Sidebar.MenuItem>
              <Sidebar.MenuButton icon={Plus} value="/onboarding/repos" render={<Link href="/onboarding/repos" />}>
                Repos and accounts
              </Sidebar.MenuButton>
            </Sidebar.MenuItem>
            <Sidebar.MenuItem>
              <Sidebar.MenuButton icon={Monitor} value="/machines" render={<Link href="/machines" />}>
                Machines
              </Sidebar.MenuButton>
            </Sidebar.MenuItem>
          </Sidebar.Menu>
        </Sidebar.Group>
      </Sidebar.Content>
      <Sidebar.Footer>
        <div className="flex items-center gap-2 px-2 pb-1">
          <User size={16} aria-hidden className="shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-body text-foreground">@{login}</span>
          <form action={signOut}>
            <Button type="submit" variant="ghost" size="compact">
              Sign out
            </Button>
          </form>
        </div>
      </Sidebar.Footer>
    </Sidebar>
  )
}

export function Shell({ login, businesses, crumbs, trailing, pane, paneLabel = 'Side pane', paneClose, paneModal, children }: ShellProps) {
  const route = usePathname()
  const router = useRouter()
  const [leftOpen, setLeftOpen] = useState(true)
  // A phone gets the page: the sidebar folds there before the first paint, and again once a row is picked.
  useLayoutEffect(() => {
    if (window.matchMedia(NARROW).matches) setLeftOpen(false)
  }, [route])
  return (
    <div className="h-dvh">
      <DesktopShell
        platform="linux"
        titleBar="card"
        title={<Title crumbs={crumbs} />}
        trailing={trailing}
        left={<Nav login={login} businesses={businesses.businesses} accounts={businesses.accounts} route={route} />}
        leftOpen={leftOpen}
        onLeftOpenChange={setLeftOpen}
        leftLabel="Sidebar"
        main={
          <main id="main" tabIndex={-1} inert={Boolean(pane && paneModal)} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
            {children}
          </main>
        }
        right={pane ?? undefined}
        rightOpen={Boolean(pane)}
        onRightOpenChange={open => !open && paneClose && router.push(paneClose)}
        rightLabel={paneLabel}
        defaultPaneSize={42}
        minPaneSize={30}
      />
    </div>
  )
}
