// The landing's sections, shared by the general page at / and the audience pages at /for/<slug>. Counts, packs and
// item titles come from the catalog; only the grids' assets and states are samples, and the page says so.
import type { ReactNode } from 'react'
import { AUDIENCES, type LedgerLine } from './audiences.ts'
import { Cell } from './cell.tsx'
import { counts, itemLine, packTiles, type Sample } from './data.ts'
import { Grid } from './grid.tsx'
import { type RunStep, RunTrack } from './run-track.tsx'
import { SignInButton } from './sign-in-button.tsx'

export const REPO = 'https://github.com/justAnArthur/just-standards'
const NPM = 'https://www.npmjs.com/package/just-standards'
const PACKS = `${REPO}/tree/main/packs`
const PACK_GUIDE = `${REPO}/blob/main/packs/README.md`
/** Where someone not yet invited asks for access. A placeholder until the owner names the real channel. */
export const REQUEST_ACCESS = `${REPO}/issues/new?title=${encodeURIComponent('Access to the just-standards web app')}`

function Mark() {
  return (
    <picture>
      <source srcSet="/brand/logo-color-white.svg" media="(prefers-color-scheme: dark)" />
      <img src="/brand/logo-color.svg" alt="" width={28} height={28} />
    </picture>
  )
}

function RequestAccess({ label = 'Request access' }: { label?: string }) {
  return (
    <a className="ls-button ls-button-link" href={REQUEST_ACCESS}>
      {label}
    </a>
  )
}

/** The page around the sections: skip link, nav, main, footer. */
export function Shell({ ready, children }: { ready: boolean; children: ReactNode }) {
  return (
    <div className="ls">
      <a className="ls-skip" href="#main">
        Skip to content
      </a>
      <header className="ls-nav">
        <a href="/" className="ls-lockup" aria-label="just-standards, home">
          <Mark />
          <span>just-standards</span>
        </a>
        <nav aria-label="Main">
          <a href="/#for">Who it’s for</a>
          <a href="/#how">How it works</a>
          <a href="/#standards">Standards</a>
        </nav>
        <div className="ls-nav-actions">
          <SignInButton label="Sign in" disabled={!ready} quiet />
          <RequestAccess />
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="ls-footer">
        <p className="ls-footer-mark">
          <Mark />
          just-standards
        </p>
        <nav aria-label="Who it’s for">
          {AUDIENCES.map(entry => (
            <a key={entry.slug} href={`/for/${entry.slug}`}>
              {entry.name}
            </a>
          ))}
        </nav>
        <nav aria-label="Elsewhere">
          <a href={REPO}>Source on GitHub</a>
          <a href={NPM}>CLI on npm</a>
          <a href={PACK_GUIDE}>Write a pack</a>
          <a href={`${REPO}/blob/main/LICENSE`}>MIT license</a>
        </nav>
      </footer>
    </div>
  )
}

/** The first screen: the claim, one sentence, the two actions, the numbers, then a sample grid that fixes itself. */
export function Hero({
  headline,
  lead,
  numbers,
  sample,
  ready,
  error,
  crumb,
  secondary,
}: {
  headline: string
  lead: string
  numbers: ReactNode
  sample: Sample
  ready: boolean
  error?: string
  crumb?: string
  /** The second action, in place of GitHub sign-in, for readers who don't know GitHub. */
  secondary?: { label: string; href: string }
}) {
  return (
    <section className={crumb ? 'ls-hero ls-hero-for' : 'ls-hero'} aria-labelledby="hero-title">
      {crumb && (
        <nav className="ls-crumb" aria-label="Breadcrumb">
          <a href="/#for">Who it’s for</a>
          <span aria-hidden="true"> / </span>
          <span aria-current="page">{crumb}</span>
        </nav>
      )}
      <h1 id="hero-title">{headline}</h1>
      <p className="ls-hero-lead">{lead}</p>
      {error && (
        <p role="alert" className="ls-alert">
          {error.toLowerCase() === 'forbidden' || error.toLowerCase() === 'unable_to_create_user'
            ? "This GitHub account isn't invited yet. Request access, and sign in once you're added."
            : `Sign-in failed: ${error}`}
        </p>
      )}
      <div className="ls-hero-actions">
        <RequestAccess />
        {secondary ? (
          <a className="ls-button ls-button-quiet ls-button-plain" href={secondary.href}>
            {secondary.label}
          </a>
        ) : (
          <SignInButton disabled={!ready} quiet />
        )}
      </div>
      {!ready && !secondary && <p className="ls-note">GitHub sign-in isn’t configured on this deployment yet.</p>}
      <p className="ls-hero-numbers">{numbers}</p>
      {!crumb && (
        <nav className="ls-hero-for-links" aria-label="Who it’s for">
          <span>For</span>
          {AUDIENCES.map(entry => (
            <a key={entry.slug} href={`/for/${entry.slug}`}>
              {entry.short}
            </a>
          ))}
        </nav>
      )}
      <Grid sample={sample} />
    </section>
  )
}

/** The ledger: what a quick look sees on the left, the standard that checks what it can't on the right. */
export function Ledger({ title, lead, lines }: { title: string; lead: string; lines: LedgerLine[] }) {
  return (
    <section id="problem" className="ls-ledger" aria-labelledby="problem-title">
      <header className="ls-section-head">
        <h2 id="problem-title">{title}</h2>
        <p>{lead}</p>
      </header>
      <table>
        <thead>
          <tr>
            <th scope="col">What a quick look sees</th>
            <th scope="col">
              <span className="ls-sr">State</span>
            </th>
            <th scope="col">What the standard checks</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(line => {
            const item = itemLine(line.item)
            return (
              <tr key={line.item}>
                <th scope="row">{line.seen}</th>
                <td className="ls-ledger-cell">
                  <Cell state="fail" />
                </td>
                <td>
                  {item.title}
                  <span className="ls-ledger-pack">{item.pack}</span>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </section>
  )
}

/** Who it's for: every audience with its situation and a link to its page, and who it isn't for. */
export function Audiences({ current, title = 'Who it’s for' }: { current?: string; title?: string }) {
  const shown = AUDIENCES.filter(entry => entry.slug !== current)
  return (
    <section id="for" className="ls-for" aria-labelledby="for-title">
      <header className="ls-section-head">
        <h2 id="for-title">{title}</h2>
        {!current && <p>People who ship a lot of AI-made work, and whose name is on it when something is wrong. Each has a page of its own.</p>}
      </header>
      <ul className={current ? 'ls-for-list ls-for-list-short' : 'ls-for-list'}>
        {shown.map(entry => (
          <li key={entry.slug}>
            <a href={`/for/${entry.slug}`}>
              <span className="ls-for-name">{entry.name}</span>
              <span className="ls-for-pain">{entry.pain}</span>
              <span className="ls-for-go">Read the page for {entry.short}</span>
            </a>
          </li>
        ))}
      </ul>
      {!current && (
        <p className="ls-for-not">
          <strong>Not for</strong> a one-off audit as a PDF, or for anyone who wants fixes merged without a person reading them.
        </p>
      )}
    </section>
  )
}

const run = (asset: string): RunStep[] => [
  { state: 'fail', label: 'Red', object: asset, text: 'The check keeps its evidence: which page, and what was missing.' },
  {
    state: 'running',
    label: 'Claude Code on it',
    object: 'on its own branch',
    text: 'It fixes the problem with the standard’s recipe, which lists the shortcuts it may not take.',
  },
  { state: 'pr-open', label: 'Pull request', object: 'on your repo', text: 'It opens a pull request and waits for your tests to pass.' },
  { state: 'checking', label: 'Checked again', object: 'on the preview', text: 'The standard is checked on the pull request’s preview, not on Claude’s word.' },
  { state: 'pass', label: 'Green', object: 'after you merge', text: 'You merge it. The cell turns green and is checked every night after.' },
]

/** How it works: standards, the grid, and a red cell's way back to green. */
export function How({ asset }: { asset: string }) {
  const total = counts()
  return (
    <section id="how" className="ls-how" aria-labelledby="how-title">
      <header className="ls-section-head ls-section-head-stack">
        <h2 id="how-title">How it works</h2>
        <p>
          A standard is written once: why it matters, how it’s checked, and how it’s fixed. You choose the packs of standards you follow. Every night each site,
          app and repo is checked against them, and the grid above is what you see. A red cell goes to Claude Code.
        </p>
      </header>
      <div className="ls-run-track">
        <RunTrack steps={run(asset)} />
        <div className="ls-run-loop">
          <svg viewBox="0 0 300 40" preserveAspectRatio="none" aria-hidden="true">
            <path d="M 300 0 V 30 H 0 V 4" vectorEffect="non-scaling-stroke" />
            <path d="M -6 12 L 0 2 L 6 12" vectorEffect="non-scaling-stroke" />
          </svg>
          <p>Still red on the preview? Claude Code goes back to it, twice at most.</p>
        </div>
      </div>
      <p className="ls-how-note">
        <strong>When the fix is a person’s decision,</strong> such as which cookie tool to use, the run writes a proposal instead of code: the problem, the
        options and the one it recommends. {total.propose} standards work this way.
      </p>
    </section>
  )
}

/** The proof: every pack with its count; with `focus`, those packs first and the rest folded into one line. */
export function Standards({ focus }: { focus?: string[] }) {
  const total = counts()
  const tiles = packTiles()
  const shown = focus
    ? focus.map(id => {
        const tile = tiles.find(candidate => candidate.id === id)
        if (!tile) throw new Error(`The landing names a pack the catalog lacks: ${id}`)
        return tile
      })
    : tiles
  const rest = focus ? tiles.filter(tile => !focus.includes(tile.id)) : []
  const shownCount = shown.reduce((sum, tile) => sum + tile.count, 0)
  return (
    <section id="standards" className="ls-standards" aria-labelledby="standards-title">
      <header className="ls-section-head ls-section-head-stack">
        <h2 id="standards-title">{focus ? `The ${shownCount} standards that matter most to you` : `${total.items} standards you can read`}</h2>
        <p>
          {focus
            ? `From ${shown.length} of the ${total.packs} built-in packs. Each one says why it matters, how it’s measured and how it’s fixed, in plain files.`
            : `In ${total.packs} packs, ${total.must} of them must pass. Each one says why it matters, how it’s measured and how it’s fixed, and cites the pages it was written from: ${total.sources} in all.`}
        </p>
      </header>
      <ul className="ls-facts">
        <li>
          <b>Checked on the preview.</b> A fix counts only when the standard passes there.
        </li>
        <li>
          <b>Nothing merges without you.</b> Every fix is a pull request a person reviews.
        </li>
        <li>
          <b>Open source, MIT.</b> Read every check before you trust it.
        </li>
      </ul>
      <ul className="ls-severity" aria-label="One square per standard">
        <li data-severity="must">Must pass</li>
        <li data-severity="should">Should</li>
        <li data-severity="nice">Nice to have</li>
      </ul>
      <ul className="ls-index">
        {shown.map(tile => (
          <li key={tile.id}>
            <span className="ls-index-title">
              {tile.title}
              <span className="ls-index-count">{tile.count}</span>
            </span>
            <span className="ls-index-cells" aria-hidden="true">
              {tile.severities.map((severity, index) => (
                <span key={index} data-severity={severity} />
              ))}
            </span>
            <span className="ls-index-items">{tile.labels.join(', ')}</span>
          </li>
        ))}
        <li className="ls-index-own">
          <span className="ls-index-title">
            {focus ? 'And the rest' : 'Your own'}
            <span className="ls-index-count">+</span>
          </span>
          <span className="ls-index-items">
            {focus ? `${rest.map(tile => tile.title).join(', ')}. Or a pack of your own: ` : 'A pack in your repo, in the same format, loaded next to these: '}
            <a href={PACK_GUIDE}>how to write one</a>.
          </span>
        </li>
      </ul>
      <p className="ls-standards-more">
        <a href={PACKS}>Read every pack on GitHub</a>
      </p>
    </section>
  )
}

/** How it fits one audience's work, three ways, set as a definition list. */
export function Fit({ title, entries, after }: { title: string; entries: { title: string; text: string }[]; after?: ReactNode }) {
  return (
    <section className="ls-fit" aria-labelledby="fit-title">
      <h2 id="fit-title">{title}</h2>
      <dl>
        {entries.map(entry => (
          <div key={entry.title}>
            <dt>{entry.title}</dt>
            <dd>{entry.text}</dd>
          </div>
        ))}
      </dl>
      {after}
    </section>
  )
}

/** Questions, answered: the objections first. */
export function Faq({ entries }: { entries: { q: string; a: ReactNode }[] }) {
  return (
    <section className="ls-faq" aria-labelledby="faq-title">
      <h2 id="faq-title">Questions</h2>
      <dl>
        {entries.map(entry => (
          <div key={entry.q} className="ls-faq-row">
            <dt>{entry.q}</dt>
            <dd>{entry.a}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** The questions every page answers, after its own. */
export const COMMON_FAQ: { q: string; a: ReactNode }[] = [
  {
    q: 'Isn’t this Lighthouse, or an SEO crawler?',
    a: 'Those measure one area, once. This checks every standard you follow, on sites and repos alike, every night, and the fixes come back as pull requests.',
  },
  {
    q: 'Won’t AI fixing AI’s work make more mess?',
    a: 'Each standard’s recipe lists the shortcuts a fix may not take, the fix counts only when the standard passes on the preview, and a person merges it.',
  },
  {
    q: 'Do I need Claude Code?',
    a: (
      <>
        For fixes, yes: they run on a machine you connect, with your Claude Code and <code>gh</code>. Checking needs nothing but a GitHub sign-in.
      </>
    ),
  },
  {
    q: 'What does it cost?',
    a: 'The web app is invite-only while it is built. The CLI and the packs are free and MIT-licensed on npm today.',
  },
]

/** The close: the claim again, the actions, and the sample grid once every standard that applies has passed. */
export function Close({ title, sample, ready }: { title: string; sample: Sample; ready: boolean }) {
  return (
    <section className="ls-close" aria-labelledby="close-title">
      <h2 id="close-title">{title}</h2>
      <div className="ls-hero-actions">
        <RequestAccess />
        <SignInButton disabled={!ready} quiet />
      </div>
      <p className="ls-close-note">The web app is invite-only while it is built. The CLI, the packs and the runner are MIT-licensed and on npm today.</p>
      <Grid sample={sample} done />
    </section>
  )
}
