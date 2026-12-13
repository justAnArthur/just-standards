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
/**
 * The fewest scanned sites any figure on a public page may rest on (k-anonymity). The public data has no per-site row:
 * every figure is an aggregate over a group of at least K_MIN sites, and a smaller group is merged into a wider one
 * (a country into its continent) or left out, never shown alone. The schema refuses a group under K_MIN.
 */
export const K_MIN = 3
/** A count of scanned sites a figure rests on: at least K_MIN. */
const group = z.number().int().min(K_MIN, `a figure must rest on at least ${K_MIN} scanned sites`)
/** A share between 0 and 1, rounded to two places. */
const share = z.number().min(0).max(1)

export const SiteData = z.strictObject({
  /** The day the sites were scanned, yyyy-mm-dd. */
  date: z.iso.date(),
  /** The standard's version the results were checked against. */
  standard: z.string(),
  /** Sites listed for the scan, scanned (a result), failed (timed out or errored), still pending. */
  listed: count,
  scanned: group,
  failed: count,
  pending: count,
  /** Countries the scanned sites' organisations are seated in. */
  countries: count,
  /**
   * The globe's dots: a country with at least K_MIN scanned sites, or, for the rest, their continent ("region"), each
   * with how many sites it holds, the median share of measured checks they met, and how many miss a must-have.
   */
  globe: z.array(
    z.strictObject({
      label: z.string(),
      region: z.boolean(),
      lat: z.number(),
      lon: z.number(),
      sites: group,
      median: share,
      withMust: count,
    }),
  ),
  /** Per kind of site with at least K_MIN scanned: how many, the median share of measured checks met, how many miss a must-have. */
  kinds: z.array(z.strictObject({ kind: Kind, title: z.string(), sites: group, median: share, withMust: count })),
  /** Per area, four items: on how many of the sites they were measured on they were met (at least K_MIN measured). */
  areas: z.record(z.string(), z.array(z.strictObject({ item: z.string(), title: z.string(), severity: Severity, met: count, measured: group }))),
  /**
   * The hero's squares: each check's findings across the scanned sites, counted by state (at least K_MIN findings per
   * check), and the squares as flat [check, state] pairs. No square says which site it came from.
   */
  cloud: z.strictObject({
    items: z.array(
      z
        .strictObject({ title: z.string(), area: z.string(), severity: Severity, met: count, not_met: count, manual: count, couldnt_measure: count })
        .refine(item => item.met + item.not_met + item.manual + item.couldnt_measure >= K_MIN, `a check's squares must rest on at least ${K_MIN} sites`),
    ),
    squares: z.array(count),
  }),
})
export type SiteData = z.infer<typeof SiteData>

/** The scans' date as the pages say it: 13 December 2026. */
export const scanDate = (data: SiteData) =>
  new Date(`${data.date}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
