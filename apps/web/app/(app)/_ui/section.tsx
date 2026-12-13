// A settings page's section: a heading, a line under it, and its forms.
import type { ReactNode } from 'react'

export function Section({ id, title, lead, children }: { id: string; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 border-border border-t pt-5">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="m-0 text-title text-foreground">
          {title}
        </h2>
        {lead && <p className="m-0 text-body text-muted-foreground">{lead}</p>}
      </div>
      {children}
    </section>
  )
}

export const LINK = 'text-foreground underline decoration-border underline-offset-4 hover:decoration-foreground'
