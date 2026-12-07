// A business's sections, under its title: the grid, its history, its runs, every pack it can follow, its settings.
import Link from 'next/link'

export type BusinessTab = 'grid' | 'history' | 'runs' | 'packs' | 'settings'

const TABS: { id: BusinessTab; label: string; path: string }[] = [
  { id: 'grid', label: 'Grid', path: '' },
  { id: 'history', label: 'History', path: '/history' },
  { id: 'runs', label: 'Runs', path: '/runs' },
  { id: 'packs', label: 'Packs', path: '/packs' },
  { id: 'settings', label: 'Settings', path: '/settings' },
]

export function BusinessTabs({ slug, current }: { slug: string; current: BusinessTab }) {
  return (
    <nav aria-label="Business" className="flex shrink-0 gap-1 overflow-x-auto border-border border-b">
      {TABS.map(tab => (
        <Link
          key={tab.id}
          href={`/b/${slug}${tab.path}`}
          aria-current={tab.id === current ? 'page' : undefined}
          className="-mb-px shrink-0 rounded-t-lg border-transparent border-b-2 px-3 py-2 text-body text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus-ring aria-[current=page]:border-foreground aria-[current=page]:text-foreground"
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
