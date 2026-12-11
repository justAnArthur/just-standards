// The v5 landing's sections, shared by / and /for/<slug>. Counts, packs and standard titles come from the catalog;
// the sample pages are made up and say so.
import { Instrument_Serif } from 'next/font/google'
import type { ReactNode } from 'react'
import { AUDIENCES, type SamplePage } from './audiences.ts'
import { contents, counts, standard } from './catalog.ts'
import { Cell } from './cell.tsx'
import { MarkedPage } from './marked-page.tsx'
import { SignIn } from './sign-in.tsx'
import './styles.css'

const serif = Instrument_Serif({ weight: '400', style: ['normal', 'italic'], subsets: ['latin'], variable: '--lv-serif' })

const REPO = 'https://github.com/justAnArthur/just-standards'
const NPM = 'https://www.npmjs.com/package/just-standards'
const PACKS = `${REPO}/tree/main/packs`
const PACK_GUIDE = `${REPO}/blob/main/packs/README.md`
/** Where someone not yet invited asks for access. A placeholder until the owner names the real channel. */
const REQUEST_ACCESS = `${REPO}/issues/new?title=${encodeURIComponent('Access to the just-standards web app')}`

function Mark() {
  return <img src="/brand/logo-color.svg" alt="" width={28} height={28} />
}

function RequestAccess() {
  return (
    <a className="lv-button" href={REQUEST_ACCESS}>
      Request access
    </a>
  )
}

/** The page around the sections: skip link, nav, main, footer. Always on paper, whatever the system's scheme. */
export function Shell({ ready, children }: { ready: boolean; children: ReactNode }) {
  return (
    <div className={`light lv ${serif.variable}`}>
      <a className="lv-skip" href="#main">
        Skip to content
      </a>
      <header className="lv-nav">
        <a href="/" className="lv-lockup" aria-label="just-standards, home">
          <Mark />
          <span>just-standards</span>
        </a>
        <nav aria-label="Main">
          <a href="/#for">Who it’s for</a>
          <a href="/#how">How it works</a>
          <a href="/#standards">The standards</a>
        </nav>
        <div className="lv-nav-actions">
          <SignIn disabled={!ready} />
          <RequestAccess />
        </div>
      </header>
      <main id="main">{children}</main>
      <footer className="lv-footer">
        <p className="lv-lockup">
          <Mark />
          <span>just-standards</span>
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
          <a href={PACK_GUIDE}>Write your own standards</a>
          <a href={`${REPO}/blob/main/LICENSE`}>MIT license</a>
        </nav>
      </footer>
    </div>
  )
}

/** The first screen: the claim and one sentence on the left, who it's for on the right, then the marked-up page. */
export function Hero({ headline, lead, sample, error, crumb }: { headline: ReactNode; lead: string; sample: SamplePage; error?: string; crumb?: string }) {
  const total = counts()
  const marks = sample.marks.map(mark => ({ ...standard(mark.item), note: mark.note }))
  return (
    <section className="lv-hero" aria-labelledby="hero-title">
      <div className="lv-hero-text">
        {crumb && (
          <nav className="lv-crumb" aria-label="Breadcrumb">
            <a href="/#for">Who it’s for</a>
            <span aria-hidden="true"> / </span>
            <span aria-current="page">{crumb}</span>
          </nav>
        )}
        <h1 id="hero-title">{headline}</h1>
        <p className="lv-lead">{lead}</p>
        {error && (
          <p role="alert" className="lv-alert">
            {error.toLowerCase() === 'forbidden' || error.toLowerCase() === 'unable_to_create_user'
              ? "This GitHub account isn't invited yet. Request access, and sign in once you're added."
              : `Sign-in failed: ${error}`}
          </p>
        )}
        <p className="lv-hero-action">
          <RequestAccess />
          <a className="lv-quiet" href={NPM}>
            Try the command-line tool
          </a>
        </p>
        <p className="lv-hero-note">
          {total.items} written standards, open source under MIT. A person approves every fix. Requests open a GitHub issue while the app is invite-only.
        </p>
      </div>
      {!crumb && (
        <nav className="lv-hero-for" aria-label="Who it’s for">
          <p>Written for</p>
          <ul>
            {AUDIENCES.map(entry => (
              <li key={entry.slug}>
                <a href={`/for/${entry.slug}`}>{entry.name}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      <MarkedPage
        page={sample}
        marks={marks}
        caption="A made-up page, marked the way the checks would mark it. Every note names a real standard. “Fix it” plays the fix."
      />
    </section>
  )
}

/** Who it's for: an index of the four audiences, each with its situation, then who it isn't for. */
export function Audiences({ current }: { current?: string }) {
  const shown = AUDIENCES.filter(entry => entry.slug !== current)
  return (
    <section id="for" className="lv-for" aria-labelledby="for-title">
      <h2 id="for-title">{current ? 'Also written for' : 'Who it’s for'}</h2>
      {!current && <p className="lv-section-lead">People who ship a lot of work made with AI, and whose name is on it when something is wrong.</p>}
      <ul>
        {shown.map(entry => (
          <li key={entry.slug}>
            <a href={`/for/${entry.slug}`}>
              <span className="lv-for-name">{entry.name}</span>
              <span className="lv-for-pain">{entry.pain}</span>
              <span className="lv-for-note" aria-hidden="true">
                “{entry.sample.marks[0]?.note}”
              </span>
              <span className="lv-for-go" aria-hidden="true">
                →
              </span>
            </a>
          </li>
        ))}
      </ul>
      {!current && <p className="lv-for-not">It isn’t a one-off audit report, and a person always approves each fix.</p>}
    </section>
  )
}

/** How it works, as the life of one mark: marked, corrected, approved. On audience pages, one line that links here. */
export function How({ compact = false }: { compact?: boolean }) {
  const total = counts()
  if (compact)
    return (
      <p className="lv-how-line">
        <Cell state="fail" size="small" /> Checked every night <span aria-hidden="true">→</span> <Cell state="running" size="small" /> fixed by Claude Code{' '}
        <span aria-hidden="true">→</span> <Cell state="pass" size="small" /> approved by you. <a href="/#how">How it works</a>
      </p>
    )
  return (
    <section id="how" className="lv-how" aria-labelledby="how-title">
      <h2 id="how-title">How it works</h2>
      <p className="lv-section-lead">One mark from the page above, from the night it’s found to the morning you approve it.</p>
      <ol>
        <li>
          <p className="lv-proof" aria-hidden="true">
            <span className="lv-marked" data-state="fail">
              <span className="lv-pin">1</span>Add a short welcome text here.
            </span>
          </p>
          <h3>
            <Cell state="fail" size="small" /> Checked every night
          </h3>
          <p>Your websites, apps and code are checked against the standards you follow. What fails is marked, with the evidence.</p>
        </li>
        <li>
          <p className="lv-proof" aria-hidden="true">
            <del>Add a short welcome text here.</del>
            <ins>Sourdough, rye and seeded loaves, out of the oven before six.</ins>
          </p>
          <h3>
            <Cell state="pr-open" size="small" /> Fixed by Claude Code
          </h3>
          <p>Each problem goes to Claude Code with the standard’s recipe, which lists the shortcuts a fix may not take.</p>
        </li>
        <li>
          <p className="lv-proof" aria-hidden="true">
            Sourdough, rye and seeded loaves, out of the oven before six.
          </p>
          <h3>
            <Cell state="pass" size="small" /> Approved by you
          </h3>
          <p>The fix counts once the standard passes on a preview of the change. Nothing goes live until you merge it.</p>
        </li>
      </ol>
      <p className="lv-how-note">
        When the fix is a person’s decision, such as which cookie tool to use, you get a short proposal instead of code: the problem, the options and the one it
        recommends. {total.propose} standards work this way.
      </p>
    </section>
  )
}

/** How it fits one audience's work, three ways. */
export function Fit({ entries }: { entries: { title: string; text: string }[] }) {
  return (
    <section className="lv-fit" aria-labelledby="fit-title">
      <h2 id="fit-title">How it fits your work</h2>
      <dl>
        {entries.map(entry => (
          <div key={entry.title}>
            <dt>{entry.title}</dt>
            <dd>{entry.text}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** The proof: the real numbers in sentences, then every pack as a line of contents; with `first`, those packs lead. */
export function Standards({ first }: { first?: string[] }) {
  const total = counts()
  const lines = contents(first)
  const mine = lines.filter(line => line.first)
  return (
    <section id="standards" className="lv-standards" aria-labelledby="standards-title">
      <div className="lv-standards-head">
        <h2 id="standards-title">
          {first ? `The ${mine.reduce((sum, line) => sum + line.count, 0)} standards that matter most to you` : `Every standard, written down`}
        </h2>
        <ul className="lv-facts">
          <li>
            <b>{total.items}</b> standards in <b>{total.packs}</b> packs, <b>{total.must}</b> of them must pass.
          </li>
          <li>
            Written from the law, the specs and the official docs: <b>{total.sources}</b> citations in all.
          </li>
          <li>Open source under MIT. Read every check before you trust it, or write your own.</li>
        </ul>
      </div>
      <ul className={first ? 'lv-contents' : 'lv-contents lv-contents-names'}>
        {lines.map(line => (
          <li key={line.id} data-first={line.first || undefined}>
            <span className="lv-contents-title">
              {line.title}
              <span>{line.count}</span>
            </span>
            {line.first && <span className="lv-contents-items">{line.titles.slice(0, 4).join(' · ')}</span>}
          </li>
        ))}
      </ul>
      <p className="lv-more">
        <a href={PACKS}>Read every standard on GitHub</a>
      </p>
    </section>
  )
}

/** The questions every page answers, after its own. */
export const COMMON_FAQ: { q: string; a: ReactNode }[] = [
  {
    q: 'Isn’t this Lighthouse, or an SEO crawler?',
    a: 'They report on one area when someone runs them. just-standards checks every standard you follow, on your websites and your code, every night, and sends a fix for each problem.',
  },
  {
    q: 'Won’t AI fixing AI’s work make more mess?',
    a: 'Each standard lists the shortcuts a fix may not take, a fix counts only when the standard passes on a preview, and a person merges it.',
  },
  {
    q: 'Do I need Claude Code?',
    a: 'For fixes, yes: they run on a computer you connect, with your own Claude Code. Once you’re invited, seeing the results needs only a GitHub sign-in.',
  },
  {
    q: 'What does it cost?',
    a: 'The web app is invite-only while it is built. The command-line tool, the standards and the fix runner are free and MIT-licensed on npm today.',
  },
]

/** Questions, answered in a column beside the heading. */
export function Faq({ entries }: { entries: { q: string; a: ReactNode }[] }) {
  return (
    <section className="lv-faq" aria-labelledby="faq-title">
      <h2 id="faq-title">Questions</h2>
      <dl>
        {entries.map(entry => (
          <div key={entry.q}>
            <dt>{entry.q}</dt>
            <dd>{entry.a}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

/** The close: the claim again, struck under in the proofreader's red, and the one action. */
export function Close({ title }: { title: string }) {
  return (
    <section className="lv-close" aria-labelledby="close-title">
      <h2 id="close-title">
        <span className="lv-underlined">{title}</span>
      </h2>
      <p className="lv-hero-action">
        <RequestAccess />
        <a className="lv-quiet" href={NPM}>
          Try the command-line tool
        </a>
      </p>
      <p className="lv-hero-note">The web app is invite-only while it’s built. The command-line tool and the standards are on npm today.</p>
    </section>
  )
}
