import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import './globals.css'

export const metadata: Metadata = {
  title: 'just-standards',
  description: 'Every business measured against its standards: the grid of assets × items, and a failing cell handed to Claude Code.',
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-background text-foreground font-sans antialiased">{children}</body>
    </html>
  )
}
