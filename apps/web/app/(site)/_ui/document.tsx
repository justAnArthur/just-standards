// The public site's document: its <html>, fonts, stylesheet and the script that sets the theme before first paint
// (DESIGN.md is the rule book). Shared by the site's root layout (../layout.tsx) and the not-found page of URLs no
// route matches (app/global-not-found.tsx), which has no layout of its own.
import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import type { ReactNode } from 'react'
import { appUrl, env } from '../../../src/env/index.ts'
import '../_styles/base.css'
import '../_styles/nav.css'
import '../_styles/hero.css'
import '../_styles/sections.css'
import '../_styles/report.css'
import '../_styles/areas.css'
import '../_styles/globe.css'
import '../_styles/price.css'
import '../_styles/faq.css'
import '../_styles/footer.css'
import '../_styles/fork.css'
import '../_styles/result.css'
import '../_styles/transition.css'
import '../_styles/waitlist.css'
import '../_styles/not-found.css'

// self-hosted, subset, OFL (licences beside the files in _fonts)
const sans = localFont({ src: '../_fonts/inter-var.woff2', weight: '100 900', variable: '--font-sans', display: 'swap' })
const serif = localFont({
  src: [
    { path: '../_fonts/instrument-serif.woff2', weight: '400', style: 'normal' },
    { path: '../_fonts/instrument-serif-italic.woff2', weight: '400', style: 'italic' },
  ],
  variable: '--font-serif',
  display: 'swap',
})

export const siteMetadata: Metadata = {
  // absolute URLs for the share card and canonical links: this deployment's own origin
  metadataBase: new URL(appUrl(env())),
  title: 'just-standards: check any website against one standard',
  description: 'A free scan of any website for law, search, speed, safety, usability and trust, with the evidence for each finding.',
}

export const siteViewport: Viewport = { width: 'device-width', initialScale: 1 }

// Before first paint: `js` gates every enhancement, the theme comes from the visitor's choice or the system, and `tr-in`
// keeps a page covered while the squares of a page transition (transition.ts) hand over.
const HEAD = `document.documentElement.classList.add('js');try{var m=localStorage.getItem('jsa-theme');document.documentElement.dataset.theme=m==='dark'||(m!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches)?'dark':'light'}catch(e){document.documentElement.dataset.theme='light'}try{if(sessionStorage.getItem('tr'))document.documentElement.classList.add('tr-in')}catch(e){}`

export function SiteDocument({ children }: { children: ReactNode }) {
  return (
    // the head script sets the class and data-theme before React hydrates
    <html lang="en" className={`${sans.variable} ${serif.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: HEAD }} />
      </head>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  )
}
