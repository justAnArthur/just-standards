'use client'
// The scripts every public page runs once it is usable: the arrival of a page transition, the header's menu and
// theme switch, and the footer's mark. Each page reads fully without them (DESIGN.md §9).
import { useEffect } from 'react'

export function Chrome() {
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    void import('../_client/transition.ts').then(({ playEnter }) => playEnter())
    void import('../_client/nav.ts').then(({ startNav }) => startNav())
    void import('../_client/footer.ts').then(({ startFooter }) => startFooter({ reduced }))
  }, [])
  return null
}
