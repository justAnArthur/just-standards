// The shape of scans.json: the real scans the public pages show, written by scripts/site-data.ts. Checked when it is
// written and when a page reads it, so a page never shows a number that isn't from a scan.
import { z } from 'zod'

const count = z.number().int().nonnegative()
const Severity = z.enum(['must', 'should', 'nice'])

/** The kind of site, as sites.yml sorts them. */
export const Kind = z.enum(['studio', 'shop', 'product', 'public', 'ngo', 'media'])
export type Kind = z.infer<typeof Kind>
export const KIND_TITLE: Record<Kind, string> = {
  studio: 'Studios',
  shop: 'Online shops',
  product: 'Products and SaaS',
  public: 'Public bodies',
  ngo: 'Non-profits',
  media: 'Publishers',
}
const KIND_ONE: Record<Kind, string> = {
  studio: 'a studio',
  shop: 'an online shop',
  product: 'a product company',
  public: 'a public body',
  ngo: 'a non-profit',
  media: 'a publisher',
}
/** How a page names a scanned site: by its kind and country, never the organisation ("a public body, Switzerland"). */
export const siteLabel = (site: { kind: Kind; country: string }) => `${KIND_ONE[site.kind]}, ${site.country}`

/**
 * A scanned site as the pages may show it: its kind, its country's name and code. No name, URL or host: until the owner
 * decides otherwise, no scanned organisation is named on a public page.
 */
const Org = { kind: Kind, country: z.string(), cc: z.string().length(2) }

export const SiteData = z.strictObject({
  /** The day the sites were scanned, yyyy-mm-dd. */
  date: z.iso.date(),
  /** The standard's version the results were checked against. */
  standard: z.string(),
  /** Sites listed for the scan, scanned (a result), failed (timed out or errored), still pending. */
  listed: count,
  scanned: count,
  failed: count,
  pending: count,
  /** Countries the scanned sites' organisations are seated in. */
  countries: count,
  /** One square per scanned site, in its country. */
  globe: z.array(z.strictObject({ ...Org, lat: z.number(), lon: z.number(), met: count, of: count, must: count })),
  /** Per kind of site, the three that meet the largest share of what was measured. */
  boards: z.array(
    z.strictObject({
      kind: Kind,
      title: z.string(),
      scanned: count,
      rows: z.array(z.strictObject({ country: z.string(), cc: z.string().length(2), met: count, of: count, must: count })),
    }),
  ),
  /** Per area, four items with on how many scanned sites each was met, of those it was measured on. */
  areas: z.record(z.string(), z.array(z.strictObject({ item: z.string(), title: z.string(), severity: Severity, met: count, measured: count }))),
  /** The hero's squares: each a real finding, as flat [item, state, site] index triples. */
  cloud: z.strictObject({
    items: z.array(z.strictObject({ title: z.string(), area: z.string(), severity: Severity })),
    sites: z.array(z.strictObject({ kind: Kind, country: z.string() })),
    squares: z.array(count),
  }),
})
export type SiteData = z.infer<typeof SiteData>

/** The scans' date as the pages say it: 13 December 2026. */
export const scanDate = (data: SiteData) =>
  new Date(`${data.date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
