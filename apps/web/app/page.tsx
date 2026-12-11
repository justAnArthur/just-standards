import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { currentUser, githubReady } from '../src/auth/index.ts'
import { env } from '../src/env/index.ts'
import { CopyCommand } from './_landing/copy-command.tsx'
import { counts, packTiles, type SampleState, sheet } from './_landing/data.ts'
import { Grid } from './_landing/grid.tsx'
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

/** One product of the suite: its name, a verb headline, two lines, an action, and its picture beside. */
function Product({
  id,
  name,
  title,
  children,
  action,
  picture,
  flip,
}: {
  id: string
  name: string
  title: string
  children: ReactNode
  action: ReactNode
  picture: ReactNode
  flip?: boolean
}) {
  return (
    <section id={id} className={flip ? 'ls-product ls-product-flip' : 'ls-product'} aria-labelledby={`${id}-title`}>
      <div className="ls-product-text">
        <p className="ls-product-name">{name}</p>
        <h2 id={`${id}-title`}>{title}</h2>
        {children}
        <div className="ls-product-action">{action}</div>
      </div>
      <div className="ls-product-picture">{picture}</div>
    </section>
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
const RUN_LOG: { mark: string; text: ReactNode; tone?: 'ask' | 'pass' }[] = [
  { mark: '✓', text: 'Checked security/headers on Shop website: fail' },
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
          <h1 id="hero-title">Keep every site up to standard</h1>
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
          <ul className="ls-hero-numbers" aria-label="What it holds">
            <li>
              <strong>{total.items}</strong> standards
            </li>
            <li>
              <strong>{total.packs}</strong> packs
            </li>
            <li>
              <strong>0</strong> merges without you
            </li>
          </ul>
          <Grid />
        </section>

        <Product
          id="checks"
          name="Checks"
          title="Every asset, checked every night"
          action={<a href="#standards">See what is checked</a>}
          picture={
            <ul className="ls-facts">
              <li>
                <strong>Websites</strong> by crawl and in a real browser: headers, consent, Core Web Vitals, axe-core, the 404 page.
              </li>
              <li>
                <strong>Web apps</strong> the same way, with the items that apply to apps.
              </li>
              <li>
                <strong>Repos</strong> on a checkout: the linter and tsc with real rules, secrets in history, a README written from the code.
              </li>
              <li>
                <strong>Nightly</strong>, when an owner turns it on for a business, in Vercel Sandbox.
              </li>
            </ul>
          }
        >
          <p>
            A business adopts packs, and each of its assets is checked against every item in them. The result is one grid: green where an asset meets the
            standard, red where it doesn’t, with the evidence.
          </p>
        </Product>

        <section id="fixes" className="ls-run" aria-labelledby="fixes-title">
          <div className="ls-product-text">
            <p className="ls-product-name">Fix runs</p>
            <h2 id="fixes-title">A red cell comes back as a pull request</h2>
            <p>The run ends only when the item passes on the pull request’s preview, not when the worker says it’s done.</p>
            <div className="ls-product-action">
              <a href={`${REPO}#cli`}>How a fix run works</a>
            </div>
          </div>
          <div className="ls-run-track">
            <ol className="ls-run-list">
              {RUN.map(step => (
                <li key={step.label} data-state={step.state}>
                  <span className="ls-run-cell" data-state={step.state} aria-hidden="true" />
                  <h3>{step.label}</h3>
                  <code className="ls-run-object">{step.object}</code>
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
            <strong>When the fix is a person’s decision,</strong> the run files a proposal instead of code: the problem, the options and the one it recommends.{' '}
            {total.propose} items work this way.
          </p>
        </section>

        <Product
          id="runner"
          name="Runner"
          title="Fixes run on your machine"
          flip
          action={
            <>
              <CopyCommand command="bunx just-standards-runner connect" />
              <a href={RUNNER}>Runner guide</a>
            </>
          }
          picture={
            <figure className="ls-log">
              <figcaption>Sample run · Shop website · sonnet-fixer</figcaption>
              <ol>
                {RUN_LOG.map((line, index) => (
                  <li key={index} data-tone={line.tone}>
                    <span className="ls-log-mark" aria-hidden="true">
                      {line.mark}
                    </span>
                    <span>{line.text}</span>
                  </li>
                ))}
              </ol>
            </figure>
          }
        >
          <p>
            Connect your laptop or a build box. Fixes run there with your Claude Code and your <code>gh</code>, and you follow each one live in the web app.
            When Claude Code asks for a tool its preset doesn’t allow, you answer Allow or Deny.
          </p>
        </Product>

        <section id="standards" className="ls-standards" aria-labelledby="standards-title">
          <div className="ls-product-text">
            <p className="ls-product-name">Standards</p>
            <h2 id="standards-title">Standards you can read, and write</h2>
            <p>
              {total.items} items in {total.packs} packs: {total.must} must, {total.should} should, {total.nice} nice. Each is a check and a recipe in plain
              files, citing the sources it was written from. The recipe names the shortcuts a fix may not take.
            </p>
            <div className="ls-product-action">
              <a href={`${REPO}/tree/main/packs`}>Browse the packs</a>
              <a href={PACK_GUIDE}>Write a pack</a>
            </div>
          </div>
          <article className="ls-sheet" aria-label={`The item ${item.key}`}>
            <header>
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
                </tbody>
              </table>
              <div className="ls-sheet-forbidden">
                <h4>Forbidden shortcuts, from its recipe</h4>
                <ul>
                  {item.forbidden.map(line => (
                    <li key={line}>{inline(line)}</li>
                  ))}
                </ul>
              </div>
            </div>
          </article>
          <ul className="ls-index">
            {tiles.map(tile => (
              <li key={tile.id}>
                <span className="ls-index-count">{tile.count}</span>
                <span className="ls-index-title">{tile.title}</span>
                <span className="ls-index-items">{tile.labels.join(', ')}</span>
              </li>
            ))}
            <li className="ls-index-own">
              <span className="ls-index-count">+</span>
              <span className="ls-index-title">Your own packs</span>
              <span className="ls-index-items">
                A pack source in your repo, loaded next to these: <a href={PACK_GUIDE}>how to write one</a>.
              </span>
            </li>
          </ul>
        </section>

        <Product
          id="cli"
          name="CLI"
          title="The same from your terminal"
          action={<a href={NPM}>just-standards on npm</a>}
          picture={
            <pre className="ls-terminal" aria-label="CLI commands">
              {`$ bunx just-standards check studio
$ bunx just-standards status studio
$ bunx just-standards fix studio site security/headers \\
    --worker sonnet-fixer
$ bunx just-standards runs sync`}
            </pre>
          }
        >
          <p>
            Check, read the state of every cell and start a fix from a terminal or CI. Piped, it prints one JSON object per line. The web app and the runner use
            the same engine.
          </p>
        </Product>

        <section className="ls-team" aria-labelledby="team-title">
          <h2 id="team-title">One grid for every business you run</h2>
          <ul>
            <li>
              <strong>Accounts and members.</strong> Install the GitHub App on an account; owners invite members by GitHub login and choose who can approve.
            </li>
            <li>
              <strong>Waivers, recorded.</strong> A cell that doesn’t apply is waived with a reason and a date it runs out, not hidden.
            </li>
            <li>
              <strong>Checked after merge.</strong> Once a labelled pull request is merged and deployed, its items are checked again on every site of that repo.
            </li>
          </ul>
          <a className="ls-button ls-button-link" href={REQUEST_ACCESS}>
            Request access
          </a>
        </section>

        <section className="ls-faq" aria-labelledby="faq-title">
          <h2 id="faq-title">Questions</h2>
          <dl>
            {FAQ.map(entry => (
              <div key={entry.q}>
                <dt>{entry.q}</dt>
                <dd>{entry.a}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="ls-close" aria-labelledby="close-title">
          <h2 id="close-title">Written once, held everywhere</h2>
          <p className="ls-close-strip" role="img" aria-label={`${total.items} cells, one per built-in item, all passing`}>
            {Array.from({ length: total.items }, (_, index) => (
              <span key={index} className="ls-cell" data-state="pass" />
            ))}
          </p>
          <div className="ls-close-actions">
            <a className="ls-button ls-button-link" href={REQUEST_ACCESS}>
              Request access
            </a>
            <SignInButton disabled={!ready} quiet />
            <p>The web app is invite-only while it is built. The CLI, the packs and the runner are MIT-licensed and on npm today.</p>
          </div>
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
