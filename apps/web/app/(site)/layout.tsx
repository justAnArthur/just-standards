// The public site's root layout: the checker, the scan, whose-site-is-this and the waitlist, in the site's own
// document (_ui/document.tsx); the signed-in app has its own root layout in ../(app).
import type { ReactNode } from 'react'
import { SiteDocument, siteMetadata, siteViewport } from './_ui/document.tsx'

export const metadata = siteMetadata
export const viewport = siteViewport

export default function SiteLayout({ children }: { children: ReactNode }) {
  return <SiteDocument>{children}</SiteDocument>
}
