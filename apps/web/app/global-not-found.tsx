// An address no route matches. The app has two root layouts ((site) and (app)) and none above them, so this page brings
// its own document: the public site's, styled like the rest of it (next.config.ts turns it on: globalNotFound).
import type { Metadata } from 'next'
import { SiteDocument, siteMetadata } from './(site)/_ui/document.tsx'
import { NotFoundPage } from './(site)/_ui/not-found.tsx'

export const metadata: Metadata = { ...siteMetadata, title: 'Page not found: just-standards' }

export default function GlobalNotFound() {
  return (
    <SiteDocument>
      <NotFoundPage />
    </SiteDocument>
  )
}
