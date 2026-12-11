// Who the landing is for, one entry per page at /for/<slug>, and the marked-up sample page each one shows. The
// reasons each audience was picked are in the v5 positioning notes. Every standard key here is checked against the
// catalog when the page renders (standard() throws), and every sample page is labelled as made up.

/** A proofreader's mark on the sample page: the standard it stands for and what the margin note says. */
export interface Mark {
  item: string
  note: string
}

/** One block of a sample page. `mark` is the index of the mark on it; `fixed` is what it shows once that passes. */
export type Block =
  | { kind: 'brand'; name: string; links: string[] }
  | { kind: 'banner'; text: string; fixed?: string; mark?: number }
  | { kind: 'headline'; text: string }
  | { kind: 'text'; text: string; fixed?: string; mark?: number }
  | { kind: 'picture'; label: string; fixed?: string; mark?: number }
  | { kind: 'button'; text: string; mark?: number }
  | { kind: 'form'; field: string; button: string; fixed?: string; mark?: number }
  | { kind: 'footer'; text: string; fixed?: string; mark?: number }
  | { kind: 'share'; title: string; fixed?: string; mark?: number }
  | { kind: 'cookie'; text: string; mark?: number }
  | { kind: 'code'; file: string; lines: { text: string; fixed?: string; mark?: number }[] }

export interface SamplePage {
  /** What the address bar shows. */
  url: string
  /** The address bar's own mark, if any. */
  urlMark?: number
  blocks: Block[]
  marks: Mark[]
}

export interface Audience {
  slug: string
  name: string
  /** The audience in a link's words: "For <short>". */
  short: string
  /** Their situation in one sentence, on the general page. */
  pain: string
  title: string
  description: string
  headline: string
  lead: string
  /** The packs that matter to them, most important first. */
  packs: string[]
  sample: SamplePage
  /** How it fits their work, three ways. */
  fit: { title: string; text: string }[]
  faq: { q: string; a: string }[]
  close: string
}

/** The general page's sample: a small bakery's website that looks finished. */
export const GENERAL_SAMPLE: SamplePage = {
  url: 'kornblum-bakery.example',
  blocks: [
    { kind: 'brand', name: 'Kornblum Bakery', links: ['Bread', 'Cakes', 'Visit'] },
    { kind: 'headline', text: 'Fresh bread, every morning' },
    {
      kind: 'text',
      text: 'Add a short welcome text here. Tell visitors what makes your bakery special.',
      fixed: 'Sourdough, rye and seeded loaves, out of the oven before six.',
      mark: 0,
    },
    { kind: 'button', text: 'Order for tomorrow' },
    { kind: 'share', title: 'Kornblum Bakery', fixed: 'Kornblum Bakery', mark: 1 },
    { kind: 'cookie', text: 'We use cookies to improve your experience.', mark: 2 },
  ],
  marks: [
    { item: 'content/no-placeholder', note: 'the template’s text, still live' },
    { item: 'sharing/og-image', note: 'shared links show no picture' },
    { item: 'legal-eu/cookie-consent', note: 'tracking starts before anyone chooses' },
  ],
}

export const AUDIENCES: Audience[] = [
  {
    slug: 'agencies',
    name: 'Agencies and freelancers',
    short: 'agencies',
    pain: 'You hand over more sites, faster. The client is the one who finds the placeholder text, the missing imprint, the blank share card.',
    title: 'just-standards for agencies and freelancers',
    description: 'Every client site checked every night against written standards, and each fix sent to the client’s repo as a pull request you review.',
    headline: 'Every client site, at the standard you’d sign',
    lead: 'AI lets you build more client sites, faster. just‑standards checks each one every night, from content and sharing to accessibility and EU legal pages, and sends every fix to the client’s repo for you to approve.',
    packs: ['content', 'seo', 'sharing', 'accessibility', 'legal-eu', 'performance', 'brand', 'security'],
    sample: {
      url: 'hale-architects.example/riverside-house',
      blocks: [
        { kind: 'brand', name: 'Hale Architects', links: ['Work', 'Studio', 'Contact'] },
        { kind: 'headline', text: 'Riverside house' },
        { kind: 'picture', label: 'Photo of the house, with no description', fixed: 'Described: “Timber house on the riverbank at dusk”', mark: 0 },
        { kind: 'share', title: 'Home', fixed: 'Riverside house · Hale Architects', mark: 1 },
        { kind: 'footer', text: '© 2026 All rights reserved.', fixed: '© 2026 Hale Architects Ltd · 4 Quay Street · Company no. 0123', mark: 2 },
      ],
      marks: [
        { item: 'accessibility/alt-text', note: 'a screen reader hears nothing' },
        { item: 'sharing/og-tags', note: 'every page shares as “Home”' },
        { item: 'legal-eu/company', note: 'who runs this site?' },
      ],
    },
    fit: [
      { title: 'One page for every client', text: 'Each client has its own sites, repo and standards. What needs fixing, across all of them, is on one page.' },
      {
        title: 'Fixes land where you work',
        text: 'Each fix is a pull request on the client’s repo, named after the standard it fixes. You review it and merge it like any other.',
      },
      {
        title: 'A definition of done you can show',
        text: 'Every standard is a readable page: why it matters, how it’s checked, the sources it was written from. Show clients what you hold their site to.',
      },
    ],
    faq: [
      {
        q: 'Can I check a site I didn’t build?',
        a: 'Yes. A website is checked from the outside, by its address, the way a visitor or a search engine sees it. Fixes need the site’s repo on GitHub.',
      },
      {
        q: 'Can one client skip a standard?',
        a: 'Yes, with a waiver: a reason and an expiry date. It stays visible until the date passes, then the standard is checked again.',
      },
    ],
    close: 'Hand over sites you’d sign',
  },
  {
    slug: 'founders',
    name: 'Founders building with AI',
    short: 'founders',
    pain: 'Your app works in the demo. You can’t tell what’s missing underneath: security settings, a privacy policy, images that never load.',
    title: 'just-standards for founders building with AI',
    description:
      'Find what a demo doesn’t show in the app you built with AI: security, privacy and broken content, checked every night and fixed as changes you approve.',
    headline: 'It looks finished. Is it?',
    lead: 'Lovable, Bolt, v0 and Cursor get you to a working product fast. just‑standards checks what a demo doesn’t show, from security settings to the privacy policy your sign-up needs, and sends each fix as a change you approve.',
    packs: ['security', 'code-quality', 'legal-eu', 'content', 'sharing', 'repo'],
    sample: {
      url: 'app.ledgerkite.example/signup',
      urlMark: 0,
      blocks: [
        { kind: 'brand', name: 'Ledgerkite', links: ['Pricing', 'Log in'] },
        { kind: 'headline', text: 'Invoices in one click' },
        { kind: 'form', field: 'you@company.com', button: 'Start free', fixed: 'By signing up you agree to our privacy policy.', mark: 1 },
        { kind: 'picture', label: 'Image failed to load', fixed: 'Screenshot of the invoice editor', mark: 2 },
      ],
      marks: [
        { item: 'security/headers', note: 'no protection headers at all' },
        { item: 'legal-eu/privacy', note: 'a sign-up with no privacy policy' },
        { item: 'content/broken-images', note: 'the picture never loads' },
      ],
    },
    fit: [
      { title: 'Plain answers', text: 'Each problem says what’s wrong, where, and why it matters, with the evidence the check found.' },
      {
        title: 'Fixes you don’t take on faith',
        text: 'A fix counts only when the standard passes on a preview of the change. Each standard lists the shortcuts a fix may not take.',
      },
      { title: 'Your own Claude Code', text: 'Fixes run on your computer, with your Claude Code and your GitHub account, and you watch each one as it runs.' },
    ],
    faq: [
      {
        q: 'I’m not a developer. Can I use it?',
        a: 'Once you’re invited, reading the results needs only a GitHub sign-in. For fixes you connect a computer with Claude Code, then approve each change.',
      },
      { q: 'Which AI builders does it work with?', a: 'Any that keeps your code in a GitHub repo. It checks what was built, not the tool that built it.' },
    ],
    close: 'Find it before your customers do',
  },
  {
    slug: 'teams',
    name: 'Engineering teams',
    short: 'engineering teams',
    pain: 'Agents write code faster than you can review it. The repo drifts: loose types, copied blocks, code that only builds on one machine.',
    title: 'just-standards for engineering teams',
    description:
      'Your real linter and type-checker on every repo, the rules your team agreed on, and drift sent back as pull requests that must pass CI and the check.',
    headline: 'Agents write it. You set the standard.',
    lead: 'Coding agents write plausible code faster than anyone can review it. just‑standards runs your real linter and type-checker on every repo, holds the rules your team wrote down, and sends drift back as a pull request that has to pass CI and the check.',
    packs: ['code-quality', 'architecture', 'repo', 'security', 'nextjs', 'payload'],
    sample: {
      url: 'github.example/ledgerkite/billing/pull/412',
      blocks: [
        {
          kind: 'code',
          file: 'src/invoices/export.ts',
          lines: [
            { text: "import { rate } from './rates'", fixed: "import { rate } from '../tax/index.ts'", mark: 1 },
            { text: '' },
            { text: 'export function total(lines: any) {', fixed: 'export function total(lines: InvoiceLine[]) {', mark: 0 },
            { text: '  // the same loop as in totals.ts and receipts.ts', fixed: '  // shared with totals.ts and receipts.ts', mark: 2 },
            { text: '  let sum = 0' },
            { text: '  for (const line of lines) sum += line.qty * line.price' },
            { text: '  return sum * (1 + rate)' },
            { text: '}' },
          ],
        },
      ],
      marks: [
        { item: 'code-quality/lint-rules', note: 'a loose type got past the linter' },
        { item: 'code-quality/typecheck', note: './rates was never committed' },
        { item: 'code-quality/duplication', note: 'copied into a third file' },
      ],
    },
    fit: [
      {
        title: 'Your tools, really run',
        text: 'tsc and your linter run on a fresh checkout, with real rules. A check that can’t measure reports an error, never a pass.',
      },
      {
        title: 'Only new problems fail',
        text: 'A baseline records what a repo already had when it adopted a standard, and it may only shrink. Old debt doesn’t block new work.',
      },
      {
        title: 'You answer, the agent waits',
        text: 'When Claude Code asks for a tool its preset doesn’t allow, the fix stops until someone answers Allow or Deny in the web app.',
      },
    ],
    faq: [
      {
        q: 'Does it replace code review?',
        a: 'No. It holds the standards you wrote down. A reviewer can read each diff against the standard’s rubric first, and a person still merges.',
      },
      {
        q: 'Can we write our own checks?',
        a: 'Yes. A pack in your own repo, in the same format as the built-in ones, loads next to them. A check imports only the SDK.',
      },
    ],
    close: 'Keep the repo the way you agreed it',
  },
  {
    slug: 'businesses',
    name: 'Businesses with their own website',
    short: 'businesses',
    pain: 'Many people, and now AI, edit your site. Offers expire, opening hours go stale, and EU rules on accessibility and cookies apply.',
    title: 'just-standards for businesses with their own website',
    description:
      'Your website checked every night for stale offers, opening hours, accessibility and EU legal pages, with each fix sent to your developer or agency.',
    headline: 'Your website, kept right',
    lead: 'Offers expire, opening hours change, new pages get written with AI, and EU rules on accessibility and cookies apply. just‑standards checks your site every night and sends each fix to your developer or agency to approve.',
    packs: ['legal-eu', 'accessibility', 'content', 'local-business', 'seo', 'ai-visibility', 'performance'],
    sample: {
      url: 'fern-garden.example',
      blocks: [
        { kind: 'banner', text: 'Summer sale: 20% off until 31 August', fixed: 'Winter hours from 1 December', mark: 0 },
        { kind: 'brand', name: 'Fern & Co. Garden Shop', links: ['Plants', 'Workshops', 'Visit'] },
        { kind: 'headline', text: 'Plants for every window' },
        { kind: 'text', text: 'Open Sundays, 10:00–16:00', fixed: 'Sundays: closed until March', mark: 1 },
        { kind: 'button', text: 'Book a workshop', mark: 2 },
      ],
      marks: [
        { item: 'content/promo-freshness', note: 'that sale ended in August' },
        { item: 'local-business/hours-current', note: 'hours from last summer' },
        { item: 'accessibility/keyboard', note: 'a keyboard can’t reach it' },
      ],
    },
    fit: [
      {
        title: 'The rules, named',
        text: 'The legal and accessibility standards cite what they come from, such as the European Accessibility Act, in force since 28 June 2025.',
      },
      {
        title: 'Found by search and AI',
        text: 'Current hours, a page for each location and text a crawler can read, so search and AI assistants send people to the right door.',
      },
      { title: 'Fixed by whoever builds your site', text: 'Your developer or agency gets each fix to approve. Nothing on your site changes until they do.' },
    ],
    faq: [
      { q: 'Do I need to be technical?', a: 'To read the results, no. Fixes go to whoever looks after your site’s code, as changes they approve.' },
      {
        q: 'Does passing mean we’re compliant?',
        a: 'No. The checks measure what can be measured on the site itself and cite their sources, but they are not legal advice.',
      },
    ],
    close: 'Keep your site right',
  },
]

export const audience = (slug: string): Audience | undefined => AUDIENCES.find(candidate => candidate.slug === slug)
