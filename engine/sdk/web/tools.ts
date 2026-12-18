// Hosted tools a site hands a visitor to, where the visitor commits: shared by packs that judge calls to action and the
// links to them (just-revenue's offer-page and tracking).

/** What a visitor does on the tool: books a time, pays, or fills in a form. */
export type ToolKind = 'booking' | 'checkout' | 'form'

/**
 * The tools' hosts by kind. A host counts with its subdomains (`acme.youcanbook.me`, `app.cal.com`), never a lookalike
 * (`notcal.com`). Add a tool to the kind it records, with its host as its links use it.
 */
export const TOOL_HOSTS: Readonly<Record<ToolKind, readonly string[]>> = {
  booking: [
    'cal.com',
    'calendly.com',
    'savvycal.com',
    'tidycal.com',
    'zcal.co',
    'youcanbook.me',
    'meetings.hubspot.com',
    'calendar.app.google',
    'reservio.com',
    'simplybook.me',
  ],
  checkout: ['buy.stripe.com', 'checkout.stripe.com', 'lemonsqueezy.com', 'gumroad.com', 'buy.paddle.com', 'pay.paddle.io'],
  form: ['tally.so', 'typeform.com', 'forms.gle', 'fillout.com', 'jotform.com'],
}

/** The kind of tool `url` is on, by its host or a parent domain of it; undefined for any other URL, and for one that doesn't parse. */
export function toolOf(url: string | URL): ToolKind | undefined {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return undefined
  }
  for (const [kind, hosts] of Object.entries(TOOL_HOSTS) as [ToolKind, readonly string[]][])
    if (hosts.some(domain => host === domain || host.endsWith(`.${domain}`))) return kind
  return undefined
}
