// The real scans the public pages show (scans.json, written by scripts/site-data.ts), checked on read.
import raw from './scans.json' with { type: 'json' }
import { SiteData } from './schema.ts'

export { scanDate, SiteData } from './schema.ts'

/** The real scans, parsed: a file that doesn't match the schema fails the page, never shows wrong numbers. */
export const siteData = (): SiteData => SiteData.parse(raw)
