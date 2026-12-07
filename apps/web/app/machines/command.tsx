'use client'
// A command to type in a terminal, with Copy.
import Copy from '@justanarthur/modo-ui/components/actions/copy'

export function Command({ text, label }: { text: string; label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-border bg-sunken py-1 pr-1 pl-3">
      <code
        tabIndex={0}
        className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-glyph font-mono text-caption text-foreground outline-none focus-visible:ring-1 focus-visible:ring-focus-ring"
        aria-label={label}
      >
        {text}
      </code>
      <Copy variant="glyph" value={text} aria-label={`Copy: ${label}`} />
    </div>
  )
}
