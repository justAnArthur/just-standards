'use client'
// One pack in the side pane, as the desktop app's Packs screen opens it: its items (each opens the item's pane, with
// the pack kept in the URL so closing the item comes back here), its changelog, and whether the business follows it.
import type { Business, CellStatus, LoadedPack } from '@justanarthur/modo-ui-standards'
import PackDetail from '@justanarthur/modo-ui-standards/blocks/pack-detail'
import { useRouter, useSearchParams } from 'next/navigation'
import { PaneFrame } from '../panes.tsx'

/**
 * `?pack=` and the pane params on the current URL. panes.tsx's usePaneHref drops cell, item and edit but keeps
 * `pack`, so a pack's own close goes through this.
 */
export function usePackHref() {
  const params = useSearchParams()
  return (key: 'pack' | 'item' | null, value?: string) => {
    const next = new URLSearchParams(params)
    for (const pane of ['cell', 'item', 'edit', ...(key === 'item' ? [] : ['pack'])]) next.delete(pane)
    if (key && value) next.set(key, value)
    const query = next.toString()
    return query ? `?${query}` : '?'
  }
}

export function PackPane({ slug, pack, business, cells }: { slug: string; pack: LoadedPack; business: Business; cells: CellStatus[] }) {
  const router = useRouter()
  const href = usePackHref()
  const close = () => router.push(href(null), { scroll: false })
  return (
    // PaneFrame's own Esc keeps `?pack=`: this one, caught first, closes the pack.
    // biome-ignore lint/a11y/noStaticElementInteractions: it only closes on Esc; the pane's controls are the focusable ones.
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDownCapture={event => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        close()
      }}
    >
      <PaneFrame label={`${pack.title} pack`}>
        <PackDetail
          pack={pack}
          businesses={[business]}
          status={{ [business.id]: cells }}
          onOpenItem={item => router.push(href('item', item), { scroll: false })}
          onOpenBusiness={() => router.push(`/b/${slug}`)}
          onClose={close}
          className="shrink-0 overflow-visible"
        />
      </PaneFrame>
    </div>
  )
}
