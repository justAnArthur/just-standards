// Who the landing is for: one entry per audience page at /for/<slug>. The reasons each was picked are in the v5
// positioning notes; every item key here is checked against the catalog when the page renders (itemLine throws).
import type { Sample } from './data.ts'

/** One line of the ledger: what a quick look sees, and the standard that checks what it can't. */
export interface LedgerLine {
  seen: string
  item: string
}

export interface Audience {
  slug: string
  /** The audience as the page names it. */
  name: string
  /** The audience in a link's words: Read the page for <short>. */
  short: string
  /** Their situation in one sentence, on the general page. */
  pain: string
  title: string
  description: string
  headline: string
  lead: string
  /** The packs that matter to them, most important first. */
  packs: string[]
  ledger: LedgerLine[]
  sample: Sample
  /** How it fits their work, three ways. */
  fit: { title: string; text: string }[]
  faq: { q: string; a: string }[]
  close: string
}

export const AUDIENCES: Audience[] = [
  {
    slug: 'agencies',
    short: 'agencies',
    name: 'Agencies and freelancers',
    pain: 'You hand over more sites, faster. The client is the one who finds the placeholder text, the dead link, the missing imprint.',
    title: 'just-standards for agencies and freelancers',
    description: 'Every client site checked every night against written standards, and each fix sent to the client’s repo as a pull request you review.',
    headline: 'Every client site, at the standard you’d sign',
    lead: 'AI lets you ship more client sites, faster. just-standards checks every one of them every night, from content and sharing to accessibility and EU legal pages, and Claude Code fixes what fails as a pull request on the client’s repo.',
    packs: ['content', 'seo', 'sharing', 'accessibility', 'legal-eu', 'performance', 'brand', 'security'],
    ledger: [
      { seen: 'The client signed off the design', item: 'content/no-placeholder' },
      { seen: 'Launch went fine', item: 'content/not-found' },
      { seen: 'The client posts the link on LinkedIn', item: 'sharing/og-tags' },
      { seen: 'There’s a cookie banner', item: 'legal-eu/cookie-consent' },
      { seen: 'Every page has a footer', item: 'legal-eu/company' },
      { seen: 'It’s fast on your laptop', item: 'performance/cwv' },
    ],
    sample: {
      packs: ['content', 'seo', 'sharing', 'accessibility', 'legal-eu', 'performance'],
      assets: [
        { name: 'Bakery website', kind: 'website' },
        { name: 'Clinic website', kind: 'website' },
        { name: 'Clinic booking', kind: 'webapp' },
        { name: 'Architect website', kind: 'website' },
        { name: 'Hotel website', kind: 'website' },
        { name: 'Law office website', kind: 'website' },
      ],
      active: { asset: 'Bakery website', item: 'content/no-placeholder' },
    },
    fit: [
      {
        title: 'One grid, every client',
        text: 'Each client is a business with its own sites, repo and packs. Every red cell across all of them is on one page.',
      },
      {
        title: 'Fixes land where you work',
        text: 'A fix is a pull request on the client’s repo, labelled with the standard it fixes. You review and merge it like any other.',
      },
      {
        title: 'A definition of done you can show',
        text: 'Each standard is a readable page: why it matters, how it’s checked, the sources it was written from. Show the client what you hold their site to.',
      },
    ],
    faq: [
      {
        q: 'Can I check a site I didn’t build?',
        a: 'Yes. A website is checked from the outside, by its address, the way a visitor or a search engine sees it. Fixes need the site’s repo on GitHub.',
      },
      {
        q: 'Can one client skip a standard?',
        a: 'Yes, with a waiver: a reason and an expiry date. The cell shows as waived on the grid until the date passes, then it’s checked again.',
      },
    ],
    close: 'Hand it over finished',
  },
  {
    slug: 'founders',
    short: 'founders',
    name: 'Founders building with AI',
    pain: 'Your app works in the demo. You can’t tell what’s missing underneath: headers, leaked keys, consent, a privacy page.',
    title: 'just-standards for founders building with AI',
    description:
      'Find what a demo doesn’t show in the app you built with AI: security, secrets, consent and legal pages, checked every night and fixed as pull requests.',
    headline: 'It looks finished. Is it?',
    lead: 'Lovable, Bolt, v0 and Cursor get you to a working product fast. just-standards checks what a demo doesn’t show, from security headers and keys in your code to consent and privacy pages, and Claude Code fixes each one as a pull request.',
    packs: ['security', 'code-quality', 'legal-eu', 'content', 'sharing', 'repo'],
    ledger: [
      { seen: 'The app works in the demo', item: 'security/headers' },
      { seen: 'You never put the .env online', item: 'security/exposed-files' },
      { seen: 'You deleted the key last week', item: 'code-quality/secrets-history' },
      { seen: 'There’s a sign-up form', item: 'legal-eu/privacy' },
      { seen: 'The landing page looks done', item: 'content/no-placeholder' },
      { seen: 'It installs on your machine', item: 'code-quality/vulns' },
    ],
    sample: {
      packs: ['security', 'code-quality', 'legal-eu', 'content', 'sharing', 'repo'],
      assets: [
        { name: 'Landing page', kind: 'website' },
        { name: 'Waitlist page', kind: 'website' },
        { name: 'Web app', kind: 'webapp' },
        { name: 'App repo', kind: 'repo' },
      ],
      active: { asset: 'Web app', item: 'security/headers' },
    },
    fit: [
      {
        title: 'Plain answers',
        text: 'Each red cell says what’s wrong, where, and why it matters, with the evidence the check found.',
      },
      {
        title: 'Fixes you don’t have to take on faith',
        text: 'A fix counts only when the standard passes on the pull request’s preview. Its recipe lists the shortcuts it may not take.',
      },
      {
        title: 'Your own Claude Code',
        text: 'Fixes run on your machine, with your Claude Code and your GitHub login, and you watch each one in the web app.',
      },
    ],
    faq: [
      {
        q: 'I’m not a developer. Can I use it?',
        a: 'Reading the grid needs only a GitHub sign-in. For fixes you connect a machine with Claude Code, then read each pull request and merge it.',
      },
      {
        q: 'Which AI builders does it work with?',
        a: 'Any that puts the code in a GitHub repo. It checks what was built, not the tool that built it.',
      },
    ],
    close: 'Find it before your customers do',
  },
  {
    slug: 'teams',
    short: 'engineering teams',
    name: 'Engineering teams',
    pain: 'Agents write code faster than you can review it. The repo drifts: loose types, swallowed errors, copy-paste, stale dependencies.',
    title: 'just-standards for engineering teams',
    description:
      'Your real linter and type-checker on every repo, the rules your team agreed on, and drift sent back as pull requests that must pass CI and the check.',
    headline: 'Agents write it. You set the standard.',
    lead: 'Coding agents produce plausible code faster than anyone can review it. just-standards runs your real linter and type-checker on every repo, holds the rules your team wrote down, and sends drift back as a pull request that has to pass CI and the check.',
    packs: ['code-quality', 'architecture', 'repo', 'security', 'nextjs', 'payload'],
    ledger: [
      { seen: 'CI is green', item: 'code-quality/lint-rules' },
      { seen: 'The agent says it type-checks', item: 'code-quality/typecheck' },
      { seen: 'The pull request looks reasonable', item: 'code-quality/duplication' },
      { seen: 'The folders look tidy', item: 'architecture/module-seams' },
      { seen: 'There is a README', item: 'repo/readme' },
      { seen: 'Agents seem to know the repo', item: 'code-quality/agents-md' },
    ],
    sample: {
      packs: ['code-quality', 'architecture', 'repo', 'nextjs', 'security', 'performance'],
      assets: [
        { name: 'API repo', kind: 'repo' },
        { name: 'Web repo', kind: 'repo' },
        { name: 'Worker repo', kind: 'repo' },
        { name: 'Web app', kind: 'webapp' },
        { name: 'Docs website', kind: 'website' },
      ],
      active: { asset: 'API repo', item: 'code-quality/lint-rules' },
    },
    fit: [
      {
        title: 'Your tools, really run',
        text: 'tsc and your linter run on a fresh checkout, with real rules. A check that can’t measure reports an error, never a pass.',
      },
      {
        title: 'Only new findings fail',
        text: 'A baseline records what a repo already had when it adopted a standard, and it may only shrink. Old debt doesn’t block new work.',
      },
      {
        title: 'You answer, the agent waits',
        text: 'When Claude Code asks for a tool its preset doesn’t allow, the run stops until someone answers Allow or Deny in the web app.',
      },
    ],
    faq: [
      {
        q: 'Does it replace code review?',
        a: 'No. It holds the standards you wrote down. A reviewer worker can read a diff against each item’s rubric first, and a person still merges.',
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
    short: 'businesses',
    name: 'Businesses with their own website',
    pain: 'Many people, and now AI, edit your site. Offers expire, opening hours go stale, and EU rules on accessibility and cookies apply.',
    title: 'just-standards for businesses with their own website',
    description:
      'Your website checked every night for EU legal pages, accessibility, stale offers and opening hours, with each fix sent to your developer or agency.',
    headline: 'Your website, kept right',
    lead: 'Offers expire, opening hours change, new pages get written with AI, and EU rules on accessibility and cookies apply. just-standards checks your site every night and sends each fix to your developer or agency to approve.',
    packs: ['legal-eu', 'accessibility', 'content', 'local-business', 'seo', 'ai-visibility', 'performance'],
    ledger: [
      { seen: 'The offers banner looks great', item: 'content/promo-freshness' },
      { seen: 'Opening hours are on the site', item: 'local-business/hours-current' },
      { seen: 'There’s a cookie banner', item: 'legal-eu/cookie-consent' },
      { seen: 'The site works with a mouse', item: 'accessibility/keyboard' },
      { seen: 'There is a contact page', item: 'content/contact-reachable' },
      { seen: 'People find you on Google', item: 'ai-visibility/answers' },
    ],
    sample: {
      packs: ['legal-eu', 'accessibility', 'content', 'local-business', 'seo', 'ai-visibility'],
      assets: [
        { name: 'Main website', kind: 'website' },
        { name: 'Online shop', kind: 'website' },
        { name: 'Booking app', kind: 'webapp' },
        { name: 'Careers site', kind: 'website' },
      ],
      active: { asset: 'Main website', item: 'content/promo-freshness' },
    },
    fit: [
      {
        title: 'The rules, named',
        text: 'The legal and accessibility standards cite what they come from, such as the European Accessibility Act, in force since 28 June 2025.',
      },
      {
        title: 'Found by search and AI',
        text: 'Current hours, a page for each location and content a crawler can read, so search and AI assistants send people to the right door.',
      },
      {
        title: 'Fixed by whoever builds your site',
        text: 'Your developer or agency gets each fix as a pull request. Nothing on your site changes until they merge it.',
      },
    ],
    faq: [
      {
        q: 'Do I need to be technical?',
        a: 'To read the grid, no. Fixes go to whoever looks after your site’s code on GitHub, as pull requests they review.',
      },
      {
        q: 'Does passing mean we’re compliant?',
        a: 'No. The checks measure what can be measured on the site itself and cite their sources, but they are not legal advice.',
      },
    ],
    close: 'Right, every night',
  },
]

export const audience = (slug: string): Audience | undefined => AUDIENCES.find(candidate => candidate.slug === slug)
