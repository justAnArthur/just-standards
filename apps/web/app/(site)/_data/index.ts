// The real scans the public pages show (scans.json, written by scripts/site-data.ts), checked on read.
import land from './globe-land.json' with { type: 'json' }
import raw from './scans.json' with { type: 'json' }
import { SiteData } from './schema.ts'

export { Kind, KIND_TITLE, scanDate, SiteData, siteLabel } from './schema.ts'

/** The real scans, parsed: a file that doesn't match the schema fails the page, never shows wrong numbers. */
export const siteData = (): SiteData => SiteData.parse(raw)

/** The globe's land: squares of geographic data (step in degrees, then latitude, longitude pairs). */
export const globeLand = (): { step: number; land: number[] } => land
