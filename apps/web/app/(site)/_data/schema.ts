// The shape of scans.json: the real scans the public pages show, written by scripts/site-data.ts. Checked when it is
// written and when a page reads it, so a page never shows a number that isn't from a scan.
import { z } from 'zod'

const count = z.number().int().nonnegative()
const Severity = z.enum(['must', 'should', 'nice'])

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
  globe: z.array(
    z.strictObject({ name: z.string(), host: z.string(), country: z.string(), lat: z.number(), lon: z.number(), met: count, of: count, must: count }),
  ),
  /** Per kind of site, the three that meet the largest share of what was measured. */
  boards: z.array(
    z.strictObject({
      kind: z.string(),
      title: z.string(),
      scanned: count,
      rows: z.array(z.strictObject({ name: z.string(), host: z.string(), met: count, of: count, must: count })),
    }),
  ),
  /** Per area, four items with on how many scanned sites each was met, of those it was measured on. */
  areas: z.record(z.string(), z.array(z.strictObject({ item: z.string(), title: z.string(), severity: Severity, met: count, measured: count }))),
  /** The hero's squares: each a real finding, as flat [item, state, site] index triples. */
  cloud: z.strictObject({
    items: z.array(z.strictObject({ title: z.string(), area: z.string(), severity: Severity })),
    sites: z.array(z.string()),
    squares: z.array(count),
  }),
})
export type SiteData = z.infer<typeof SiteData>

/** The scans' date as the pages say it: 13 December 2026. */
export const scanDate = (data: SiteData) =>
  new Date(`${data.date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
