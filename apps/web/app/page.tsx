import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { currentUser, githubReady } from '../src/auth/index.ts'
import { env } from '../src/env/index.ts'
import { Cell } from './_landing/cell.tsx'
import { CopyCommand } from './_landing/copy-command.tsx'
import { counts, itemsByKind, packTiles, type SampleState, sampleBusinesses, sheet } from './_landing/data.ts'
import { Grid } from './_landing/grid.tsx'
import { Rail, type RailProduct } from './_landing/rail.tsx'
import { SignInButton } from './_landing/sign-in-button.tsx'
import './_landing/landing.css'

export const dynamic = 'force-dynamic'

const REPO = 'https://github.com/justAnArthur/just-standards'
const NPM = 'https://www.npmjs.com/package/just-standards'
const PACK_GUIDE = `${REPO}/blob/main/packs/README.md`
const RUNNER = `${REPO}/tree/main/apps/runner#readme`
/** Where someone not yet invited asks for access. A placeholder until the owner names the real channel. */
const REQUEST_ACCESS = `${REPO}/issues/new?title=${encodeURIComponent('Access to the just-standards web app')}`

/** Inline code from a recipe line: its backticked spans set as code, the rest as text. */
const inline = (text: string): ReactNode[] => text.split('`').map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part))

function Mark() {
  return (
    <picture>
      <source srcSet="/brand/logo-color-white.svg" media="(prefers-color-scheme: dark)" />
      <img src="/brand/logo-color.svg" alt="" width={28} height={28} />
    </picture>
  )
}

const RUN: { state: SampleState | 'checking'; label: string; object: string; text: string }[] = [
  { state: 'fail', label: 'Fail', object: 'security/headers', text: 'The check keeps the evidence: which response, which header, on which page.' },
  { state: 'running', label: 'Worker on it', object: 'sonnet-fixer', text: 'Claude Code fixes it in its own worktree, with the item’s recipe.' },
  { state: 'pr-open', label: 'PR open', object: 'std:security/headers', text: 'A labelled pull request; the worker waits for CI and fixes what fails.' },
  { state: 'checking', label: 'Checking', object: 'the PR’s preview', text: 'The item is checked on the preview deployment, not on the worker’s word.' },
  { state: 'pass', label: 'Pass', object: 'every site of the repo', text: 'Merged and deployed, it is checked again on every site of that repo.' },
]

/** A fix run as the web app shows it. Sample lines, labelled so on the page. */
const RUN_LOG: { mark: string; text: ReactNode; tone?: 'ask' | 'pass' | 'fail' }[] = [
  { mark: '✕', tone: 'fail', text: 'Checked security/headers on Shop website: fail' },
  { mark: '✓', text: 'Worktree .worktrees/std-headers, dependencies installed from the lockfile' },
  { mark: '…', text: 'Claude Code reads next.config.ts and the recipe’s owning layer' },
  {
    mark: '?',
    tone: 'ask',
    text: (
      <>
        Claude Code asks for <code>Bash(bun run build)</code>, which the preset doesn’t allow
        <span className="ls-log-answers" aria-hidden="true">
          <span>Allow</span>
          <span>Deny</span>
        </span>
      </>
    ),
  },
  { mark: '✓', text: 'Pull request opened, labelled std:security/headers; CI passed' },
  { mark: '✓', tone: 'pass', text: 'Checked on the pull request’s preview: pass' },
]

const KIND_TITLE = { website: 'Websites', webapp: 'Web apps', repo: 'Repos' } as const
const KIND_HOW = {
  website: 'By crawl and in a real browser: headers, consent, Core Web Vitals, axe-core, the 404 page.',
  webapp: 'The same way as a website, with the items that apply to apps.',
  repo: 'On a checkout: the linter and tsc with real rules, secrets in history, a README written from the code.',
} as const

/** A few lines as `standards status` prints them. Sample lines, labelled so on the page. */
const STATUS: { state: 'pass' | 'fail'; item: string; note: string }[] = [
  { state: 'fail', item: 'security/headers', note: 'no Strict-Transport-Security' },
  { state: 'pass', item: 'security/cookie-flags', note: '' },
  { state: 'fail', item: 'performance/static-cache', note: 'no max-age on /_next/static' },
  { state: 'pass', item: 'seo/indexable', note: '' },
  { state: 'pass', item: 'accessibility/axe', note: '' },
]

/** A sample account's people, as the members page lists them. */
const MEMBERS: { who: string; role: string; can: string }[] = [
  { who: 'Owner', role: 'you', can: 'Invites members, turns the nightly check on, approves fix runs' },
  { who: 'Member', role: 'a developer', can: 'Approves fix runs, chosen by the owner' },
  { who: 'Member', role: 'a designer', can: 'Reads the grid and every run' },
]

/** The suite, as the rail lists it: each product with the cell state it stands for. */
const SUITE: RailProduct[] = [
  { id: 'checks', name: 'Checks', line: 'Every asset, every night', state: 'fail' },
  { id: 'fixes', name: 'Fix runs', line: 'A pull request per red cell', state: 'pr-open' },
  { id: 'runner', name: 'Runner', line: 'Fixes on your machine', state: 'running' },
  { id: 'standards', name: 'Standards', line: 'Readable, and yours to write', state: 'pass-older' },
  { id: 'cli', name: 'CLI', line: 'The same from a terminal', state: 'pass' },
]

const FAQ: { q: string; a: ReactNode }[] = [
  {
    q: 'What does it check?',
    a: 'Websites, web apps and repos, against the packs each business adopts: from security headers and Core Web Vitals to a README written from the code. Each item says why it matters, how it is measured and how it is fixed.',
  },
  {
    q: 'What do I install?',
    a: (
      <>
        To see the grid, nothing: you sign in with GitHub and install the GitHub App on the repos to check. For fixes, connect a machine with Claude Code and{' '}
        <code>gh</code>: <code>bunx just-standards-runner connect</code>.
      </>
    ),
  },
  {
    q: 'Where do checks and fixes run?',
    a: 'Checks run in Vercel Sandbox, or on your connected machine while it is online; the nightly check always runs in Vercel Sandbox. Fixes run on your machine, with your Claude Code, and open the pull request from there.',
  },
  {
    q: 'Does anything merge without me?',
    a: 'No. A fix run ends in a pull request whose item passed on the preview. You review and merge it; a reviewer worker can read the diff against each item’s rubric first.',
  },
  {
    q: 'Can I use my own standards?',
    a: 'Yes. Keep them in your own repo as a pack source, in the same format as the built-in packs, and load them next to them. A check imports only the SDK.',
  },
  {
    q: 'Is it open source?',
    a: 'Yes, MIT: the CLI and the packs on npm as just-standards, the runner as just-standards-runner. The web app lives in the same repo.',
  },
]

export default async function Landing({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await currentUser(await headers())) redirect('/dashboard')
  const { error } = await searchParams
  const ready = githubReady(env())
  const total = counts()
  const item = sheet()
  const tiles = packTiles()
  const kinds = itemsByKind()
  const businesses = sampleBusinesses().slice(0, 2)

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
          <a href="#checks">Checks</a>
          <a href="#fixes">Fix runs</a>
          <a href="#runner">Runner</a>
          <a href="#standards">Standards</a>
          <a href="#cli">CLI</a>
        </nav>
        <div className="ls-nav-actions">
          <SignInButton label="Sign in" disabled={!ready} quiet />
          <a className="ls-button ls-button-link" href={REQUEST_ACCESS}>
            Request access
          </a>
        </div>
      </header>

      <main id="main">
        <section className="ls-hero" aria-labelledby="hero-title">
          <h1 id="hero-title">Written once, held everywhere</h1>
          <p className="ls-hero-lead">
            just-standards checks every website, web app and repo you run against written standards, and Claude Code fixes what fails as a pull request.
          </p>
          {error && (
            <p role="alert" className="ls-alert">
              {error.toLowerCase() === 'forbidden' || error.toLowerCase() === 'unable_to_create_user'
                ? "This GitHub account isn't invited yet. Request access, and sign in once you're added."
                : `Sign-in failed: ${error}`}
            </p>
          )}
          <div className="ls-hero-actions">
            <a className="ls-button ls-button-link" href={REQUEST_ACCESS}>
              Request access
            </a>
            <SignInButton disabled={!ready} quiet />
          </div>
          {!ready && <p className="ls-note">GitHub sign-in isn’t configured on this deployment yet.</p>}
          <p className="ls-hero-numbers">
            <strong>{total.items}</strong> items in <strong>{total.packs}</strong> packs · <strong>{total.must}</strong> must pass ·{' '}
            <span className="ls-nowrap">open source, MIT</span>
          </p>
          <Grid />
        </section>

        <div className="ls-suite">
          <Rail
            products={SUITE}
            action={
              <a className="ls-button ls-button-link" href={REQUEST_ACCESS}>
                Request access
              </a>
            }
          />
          <section id="checks" className="ls-checks" aria-labelledby="checks-title">
            <header className="ls-head">
              <p className="ls-product-name">
                <Cell state="fail" size="small" />
                Checks
              </p>
              <h2 id="checks-title">Every asset, checked every night</h2>
              <p>
                A business adopts packs, and each asset is checked against every item that applies to it: nightly in Vercel Sandbox once an owner turns it on,
                or on your machine when you start a check. Below, one square is one item.
              </p>
              <div className="ls-product-action">
                <a href="#standards">See every item</a>
              </div>
            </header>
            <ul className="ls-severity" aria-label="Square shades">
              <li data-severity="must">Must</li>
              <li data-severity="should">Should</li>
              <li data-severity="nice">Nice</li>
            </ul>
            <ul className="ls-kinds">
              {kinds.map(kind => (
                <li key={kind.kind}>
                  <p className="ls-kind-count">
                    {kind.count}
                    <span> of {total.items} items</span>
                  </p>
                  <h3>{KIND_TITLE[kind.kind]}</h3>
                  <p
                    className="ls-kind-cells"
                    role="img"
                    aria-label={`${kind.count} items apply to a ${kind.word}: ${kind.must} must, ${kind.should} should, ${kind.nice} nice`}
                  >
                    {(['must', 'should', 'nice'] as const).flatMap(severity =>
                      Array.from({ length: kind[severity] }, (_, index) => <span key={`${severity}-${index}`} data-severity={severity} />),
                    )}
                  </p>
                  <p>{KIND_HOW[kind.kind]}</p>
                </li>
              ))}
            </ul>
          </section>

          <section id="fixes" className="ls-run" aria-labelledby="fixes-title">
            <header className="ls-head ls-head-wide">
              <p className="ls-product-name">
                <Cell state="pr-open" size="small" />
                Fix runs
              </p>
              <h2 id="fixes-title">A red cell comes back as a pull request</h2>
              <p>The run ends only when the item passes on the pull request’s preview, not when the worker says it’s done.</p>
              <div className="ls-product-action">
                <a href={`${REPO}#cli`}>How a fix run works</a>
              </div>
            </header>
            <div className="ls-run-track">
              <ol className="ls-run-list">
                {RUN.map(step => (
                  <li key={step.label} data-state={step.state}>
                    <span className="ls-run-cell" aria-hidden="true">
                      <Cell state={step.state} className="ls-run-glyph" />
                    </span>
                    <h3>{step.label}</h3>
                    <span className="ls-run-where">{step.object}</span>
                    <p>{step.text}</p>
                  </li>
                ))}
              </ol>
              <div className="ls-run-loop">
                <svg viewBox="0 0 300 40" preserveAspectRatio="none" aria-hidden="true">
                  <path d="M 300 0 V 30 H 0 V 4" vectorEffect="non-scaling-stroke" />
                  <path d="M -6 12 L 0 2 L 6 12" vectorEffect="non-scaling-stroke" />
                </svg>
                <p>While it fails on the preview, the worker is sent back. Twice at most.</p>
              </div>
            </div>
            <p className="ls-run-note">
              <strong>When the fix is a person’s decision,</strong> the run files a proposal instead of code: the problem, the options and the one it
              recommends. {total.propose} items work this way.
            </p>
          </section>

          <section id="runner" className="ls-band" aria-labelledby="runner-title">
            <figure className="ls-log">
              <figcaption>Sample run · Shop website · sonnet-fixer</figcaption>
              <ol>
                {RUN_LOG.map((line, index) => (
                  <li key={index} data-tone={line.tone}>
                    <span className="ls-log-mark" aria-hidden="true">
                      {line.tone === 'pass' ? <Cell state="pass" size="small" /> : line.mark}
                    </span>
                    <span>{line.text}</span>
                  </li>
                ))}
              </ol>
            </figure>
            <header className="ls-product-text">
              <p className="ls-product-name">
                <Cell state="running" size="small" />
                Runner
              </p>
              <h2 id="runner-title">Fixes run on your machine</h2>
              <p>
                Connect your laptop or a build box. Fixes run there with your Claude Code and your <code>gh</code>, and you follow each one live in the web app.
                When Claude Code asks for a tool its preset doesn’t allow, you answer Allow or Deny.
              </p>
              <div className="ls-product-action">
                <CopyCommand command="bunx just-standards-runner connect" />
                <a href={RUNNER}>Runner guide</a>
              </div>
            </header>
          </section>

          <section id="standards" className="ls-standards" aria-labelledby="standards-title">
            <header className="ls-head ls-head-wide">
              <p className="ls-product-name">
                <Cell state="pass-older" size="small" />
                Standards
              </p>
              <h2 id="standards-title">Standards you can read, and write</h2>
              <p>
                {total.items} items in {total.packs} packs: {total.must} must, {total.should} should, {total.nice} nice. Each is a check and a recipe in plain
                files, citing the sources it was written from.
              </p>
              <div className="ls-product-action">
                <a href={`${REPO}/tree/main/packs`}>Browse the packs</a>
                <a href={PACK_GUIDE}>Write a pack</a>
              </div>
            </header>
            <article className="ls-sheet" aria-label={`The item ${item.key}`}>
              <header>
                <p className="ls-sheet-lead">One of them, opened. Its recipe names the shortcuts a fix may not take.</p>
                <h3>{item.title}</h3>
                <p>
                  <code>{item.key}</code> · version {item.version}
                </p>
              </header>
              <div className="ls-sheet-body">
                <table>
                  <tbody>
                    <tr>
                      <th scope="row">Severity</th>
                      <td>{item.severity}</td>
                    </tr>
                    <tr>
                      <th scope="row">Check</th>
                      <td>{item.check}</td>
                    </tr>
                    <tr>
                      <th scope="row">Applies to</th>
                      <td>{item.appliesTo}</td>
                    </tr>
                    <tr>
                      <th scope="row">Sources</th>
                      <td>{item.sources}</td>
                    </tr>
                    <tr>
                      <th scope="row">Done when</th>
                      <td>
                        every response carries
                        <ul className="ls-sheet-carries">
                          {item.carries.map(name => (
                            <li key={name}>
                              <code>{name}</code>
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  </tbody>
                </table>
                <div className="ls-sheet-forbidden">
                  <h4>Forbidden shortcuts, from its recipe</h4>
                  <ul>
                    {item.forbidden.map(line => (
                      <li key={line}>
                        <span>{inline(line)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </article>
            <ul className="ls-index">
              {tiles.map(tile => (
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
                  Your own<span className="ls-index-count">+</span>
                </span>
                <span className="ls-index-items">
                  A pack source in your repo, loaded next to these: <a href={PACK_GUIDE}>how to write one</a>.
                </span>
              </li>
            </ul>
          </section>

          <section id="cli" className="ls-cli" aria-labelledby="cli-title">
            <header className="ls-head ls-head-wide">
              <p className="ls-product-name">
                <Cell state="pass" size="small" />
                CLI
              </p>
              <h2 id="cli-title">The same from your terminal</h2>
              <p>Check, read the state of every cell and start a fix from a terminal or CI. Piped, it prints one JSON object per line.</p>
              <div className="ls-product-action">
                <a href={NPM}>just-standards on npm</a>
              </div>
            </header>
            <figure className="ls-status">
              <figcaption>Sample session</figcaption>
              <pre>
                <span className="ls-status-cmd">$ bunx just-standards check studio</span>
                {STATUS.map(row => (
                  <span key={row.item} data-state={row.state}>
                    {`\n  `}
                    <b>{row.state === 'pass' ? '✓' : '✕'}</b>
                    {` ${'site'.padEnd(10)} ${row.item.padEnd(28)} `}
                    {row.note && <i>{row.note}</i>}
                  </span>
                ))}
                {`\n\n`}
                <span className="ls-status-cmd">$ bunx just-standards fix studio site security/headers --worker sonnet-fixer</span>
              </pre>
            </figure>
          </section>

          <section id="teams" className="ls-team" aria-labelledby="team-title">
            <header className="ls-product-text">
              <p className="ls-product-name">Teams</p>
              <h2 id="team-title">One grid for every business you run</h2>
              <p>
                Install the GitHub App on an account and add its businesses. Owners invite members by GitHub login and choose who can approve a fix run. Once a
                labelled pull request is merged and deployed, its items are checked again on every site of that repo.
              </p>
              <div className="ls-product-action">
                <a className="ls-button ls-button-link" href={REQUEST_ACCESS}>
                  Request access for a team
                </a>
              </div>
            </header>
            <figure className="ls-members">
              <figcaption>Sample account, from the grid above: one cell per pack, its worst item</figcaption>
              <ul className="ls-businesses">
                {businesses.map(business => (
                  <li key={business.name}>
                    <p>
                      <b>{business.name}</b>
                      <span className="ls-muted">
                        {' '}
                        · {business.passing}/{business.counted} items passing, {business.failing} with a fail
                      </span>
                    </p>
                    <table className="ls-business-grid">
                      <tbody>
                        {business.assets.map(asset => (
                          <tr key={asset.name}>
                            <th scope="row">{asset.name}</th>
                            {asset.packs.map(pack => (
                              <td key={pack.pack} title={pack.title}>
                                <Cell state={pack.state} />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </li>
                ))}
              </ul>
              <table>
                <tbody>
                  {MEMBERS.map(member => (
                    <tr key={member.role}>
                      <th scope="row">
                        {member.who}
                        <span className="ls-muted">, {member.role}</span>
                      </th>
                      <td>{member.can}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="ls-waiver">
                <Cell state="waived" />
                <span>
                  Waived until 1 March 2027: <code>seo/indexable</code> on Docs website, “staging copy, kept out of search”.
                </span>
              </p>
            </figure>
          </section>
        </div>

        <section className="ls-faq" aria-labelledby="faq-title">
          <h2 id="faq-title">Questions</h2>
          <dl>
            {FAQ.map(entry => (
              <div key={entry.q} className="ls-faq-row">
                <dt>{entry.q}</dt>
                <dd>{entry.a}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="ls-close" aria-labelledby="close-title">
          <h2 id="close-title">Green, and kept green</h2>
          <div className="ls-hero-actions">
            <a className="ls-button ls-button-link" href={REQUEST_ACCESS}>
              Request access
            </a>
            <SignInButton disabled={!ready} quiet />
          </div>
          <p className="ls-close-note">The web app is invite-only while it is built. The CLI, the packs and the runner are MIT-licensed and on npm today.</p>
          <Grid done />
        </section>
      </main>

      <footer className="ls-footer">
        <p className="ls-footer-mark">
          <Mark />
          just-standards
        </p>
        <nav aria-label="Elsewhere">
          <a href={REPO}>Source on GitHub</a>
          <a href={NPM}>CLI on npm</a>
          <a href={RUNNER}>Runner</a>
          <a href={PACK_GUIDE}>Write a pack</a>
          <a href={`${REPO}/blob/main/LICENSE`}>MIT license</a>
        </nav>
      </footer>
    </div>
  )
}
