import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import type { ReactNode } from 'react'
import { currentUser, githubReady } from '../src/auth/index.ts'
import { env } from '../src/env/index.ts'
import { CopyCommand } from './_landing/copy-command.tsx'
import { ACTIVE, counts, heroGrid, kindWord, packTiles, SAMPLE_LABEL, type SampleState, sheet } from './_landing/data.ts'
import { SignInButton } from './_landing/sign-in-button.tsx'
import './_landing/landing.css'

export const dynamic = 'force-dynamic'

const REPO = 'https://github.com/justAnArthur/just-standards'
const NPM = 'https://www.npmjs.com/package/just-standards'
const PACK_GUIDE = `${REPO}/blob/main/packs/README.md`

const LEGEND: SampleState[] = ['pass', 'fail', 'running', 'pr-open', 'waived', 'na']

/** Inline code from a recipe line: its backticked spans set as code, the rest as text. */
const inline = (text: string): ReactNode[] => text.split('`').map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part))

function Mark({ className }: { className?: string }) {
  return (
    <picture className={className}>
      <source srcSet="/brand/logo-color-white.svg" media="(prefers-color-scheme: dark)" />
      <img src="/brand/logo-color.svg" alt="" width={28} height={28} />
    </picture>
  )
}

/** The hero grid: sample assets × real items, one cell (ACTIVE) played from fail to pass. */
function Grid() {
  const { groups, rows } = heroGrid()
  const played = ['fail', 'running', 'pr-open', 'pass'] as const
  return (
    <figure className="ls-grid-figure">
      <div className="ls-grid-head">
        <figcaption>
          Sample grid: six assets against {groups.reduce((sum, group) => sum + group.columns.length, 0)} items of six packs
          <span className="ls-grid-cut-3">, the first three shown at this width</span>
          <span className="ls-grid-cut-2">, the first two shown at this width</span>.
        </figcaption>
        <ul className="ls-legend" aria-label="Cell states">
          {LEGEND.map(state => (
            <li key={state}>
              <span className="ls-cell" data-state={state} aria-hidden="true" />
              {SAMPLE_LABEL[state]}
            </li>
          ))}
        </ul>
      </div>
      <div className="ls-grid-scroll">
        <table className="ls-grid">
          <colgroup>
            <col className="ls-col-asset" />
            {groups.map(group => [
              <col key={group.pack} span={group.columns.length} data-pack={group.pack} />,
              <col key={`${group.pack}-gap`} className="ls-col-gap" data-pack={group.pack} />,
            ])}
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="ls-grid-corner">
                <span className="ls-sr">Asset</span>
              </th>
              {groups.map(group => [
                <th key={group.pack} scope="colgroup" colSpan={group.columns.length} className="ls-grid-pack" data-pack={group.pack}>
                  {group.title}
                </th>,
                <td key={`${group.pack}-gap`} className="ls-grid-gap" data-pack={group.pack} />,
              ])}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => {
              const active = row.name === ACTIVE.asset
              return (
                <tr key={row.name} className={active ? 'ls-grid-active' : undefined}>
                  <th scope="row">
                    <span className="ls-grid-asset">{row.name}</span>
                    {active ? (
                      <span className="ls-grid-status">
                        {played.map(state => (
                          <span key={state} className="ls-play-label" data-step={state}>
                            {state === 'pass' ? `Passed on the PR's preview · ${ACTIVE.item}` : `${SAMPLE_LABEL[state]} · ${ACTIVE.item}`}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="ls-grid-kind">{kindWord(row.kind)}</span>
                    )}
                  </th>
                  {row.cells.map((cell, index) => {
                    const pack = cell.key.split('/')[0]
                    const last = row.cells[index + 1]?.key.split('/')[0] !== pack
                    const isPlayed = active && cell.key === ACTIVE.item
                    return [
                      <td key={cell.key} data-pack={pack}>
                        {isPlayed ? (
                          <span className="ls-cell ls-played" title={`${cell.label}: fixed by a worker`} aria-hidden="true">
                            {played.map(state => (
                              <span key={state} className="ls-cell ls-play" data-state={state} data-step={state} />
                            ))}
                          </span>
                        ) : (
                          <span className="ls-cell" data-state={cell.state} title={`${cell.label}: ${SAMPLE_LABEL[cell.state]}`} aria-hidden="true" />
                        )}
                        <span className="ls-sr">
                          {cell.label}: {isPlayed ? 'Fail, then fixed by a worker and passed' : SAMPLE_LABEL[cell.state]}
                        </span>
                      </td>,
                      last && <td key={`${pack}-gap`} className="ls-grid-gap" data-pack={pack} />,
                    ]
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </figure>
  )
}

const RUN: { state: SampleState | 'checking'; label: string; object: string; text: string }[] = [
  {
    state: 'fail',
    label: 'Fail',
    object: 'security/headers',
    text: 'The check finds what is missing and keeps the evidence: which response, which header, on which page.',
  },
  {
    state: 'running',
    label: 'Worker on it',
    object: 'sonnet-fixer',
    text: 'Claude Code fixes it in its own worktree, with the item’s recipe and what earlier fix runs learned about this codebase.',
  },
  { state: 'pr-open', label: 'PR open', object: 'std:security/headers', text: 'It opens a labelled pull request, waits for CI and fixes what fails.' },
  {
    state: 'checking',
    label: 'Checking',
    object: 'the PR’s preview',
    text: 'The item is checked again on the pull request’s preview deployment, not on the worker’s word.',
  },
  {
    state: 'pass',
    label: 'Pass',
    object: 'every site of the repo',
    text: 'Merged and deployed, the item is checked again on every site of that repo, and the cell turns green.',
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
          <a href={`${REPO}/tree/main/packs`}>Packs</a>
          <a href={NPM}>npm</a>
          <a href={PACK_GUIDE}>Write a pack</a>
        </nav>
        <SignInButton label="Sign in" disabled={!ready} quiet />
      </header>

      <main id="main">
        <section className="ls-hero" aria-labelledby="hero-title">
          <h1 id="hero-title">Every site, one standard</h1>
          <div className="ls-hero-side">
            <p>
              Write a standard once, as a check that measures it and a recipe that fixes it. Every website, web app and repo you run is checked against it, and
              a red cell goes to Claude Code, which comes back with a pull request.
            </p>
            {error && (
              <p role="alert" className="ls-alert">
                {error.toLowerCase() === 'forbidden' || error.toLowerCase() === 'unable_to_create_user'
                  ? "This GitHub account isn't invited yet. Ask the owner to add your login."
                  : `Sign-in failed: ${error}`}
              </p>
            )}
            <SignInButton disabled={!ready} />
            {!ready && <p className="ls-note">GitHub sign-in isn’t configured on this deployment yet.</p>}
            <CopyCommand command="bunx just-standards --help" />
          </div>
          <Grid />
        </section>

        <section className="ls-item" aria-labelledby="item-title">
          <div className="ls-item-text">
            <h2 id="item-title">A standard you can read and run</h2>
            <p>
              Each item in a pack says why it matters, how it is measured and how it is fixed, in plain files beside its check: <code>item.yml</code>,{' '}
              <code>recipe.md</code>, <code>check.ts</code> and its test.
            </p>
            <p>
              The recipe names the layer that owns the fix and the shortcuts a fix may not take, so a green cell means the asset meets the standard, not that
              the check was talked round.
            </p>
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
                    <th scope="row">Group</th>
                    <td>{item.group}: the items one fix serves together</td>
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
            <footer>One of the {item.total} built-in items</footer>
          </article>
        </section>

        <section className="ls-run" aria-labelledby="run-title">
          <h2 id="run-title">A red cell comes back as a pull request</h2>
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
              <p>While the item fails on the preview, the worker is sent back. Twice at most.</p>
            </div>
          </div>
          <div className="ls-run-side">
            <p>
              <strong>When the fix is a person’s decision,</strong> the run files a proposal instead of code: the problem, the options with their trade-offs,
              and the one it recommends. {total.propose} items work this way.
            </p>
            <div>
              <p>
                <strong>When a cell doesn’t apply,</strong> you waive it in the business’s file, with a reason and, if you want, a date it runs out. The cell
                says so instead of turning green.
              </p>
              <pre aria-label="A waiver, as an example">{`waivers:
  - item: performance/cwv
    asset: site
    reason: too little traffic for field data
    until: 2027-03-31`}</pre>
            </div>
          </div>
        </section>

        <section className="ls-packs" aria-labelledby="packs-title">
          <div className="ls-packs-head">
            <h2 id="packs-title">
              {total.items} items in {total.packs} packs, ready to adopt
            </h2>
            <p>
              {total.must} are must, {total.should} should, {total.nice} nice. A business adopts whole packs at a version, and every item cites the sources it
              was written from.
            </p>
          </div>
          <ul className="ls-tiles">
            {tiles.map(tile => (
              <li key={tile.id} className="ls-tile">
                <span className="ls-tile-count">
                  {tile.count}
                  <span className="ls-sr"> items</span>
                </span>
                <h3>{tile.title}</h3>
                <span className="ls-tile-cells" aria-hidden="true">
                  {tile.labels.map(label => (
                    <span key={label} className="ls-cell" />
                  ))}
                </span>
                <p>{tile.labels.join(', ')}</p>
              </li>
            ))}
            <li className="ls-tile ls-tile-own">
              <h3>Your own packs</h3>
              <p>Keep your standards in your own repo, in the same format, and load them next to these. A check imports only the SDK.</p>
              <pre aria-label="A pack source's files">
                {`my-standards/
  standards.yml
  packs/<pack>/pack.yml
  packs/<pack>/items/<item>/
    item.yml  recipe.md
    check.ts  check.test.ts`}
              </pre>
            </li>
          </ul>
        </section>

        <section className="ls-close" aria-labelledby="close-title">
          <h2 id="close-title">Written once, held everywhere</h2>
          <p className="ls-close-strip" role="img" aria-label={`${total.items} cells, one per built-in item, all passing`}>
            {Array.from({ length: total.items }, (_, index) => (
              <span key={index} className="ls-cell" data-state="pass" />
            ))}
          </p>
          <p className="ls-close-caption">{total.items} cells, one for each built-in item, the way an asset looks when it meets all of them.</p>
          <div className="ls-close-actions">
            <SignInButton disabled={!ready} />
            <CopyCommand command="bun add -g just-standards" />
            <p>The web app is invite-only while it is built. The CLI and the packs are MIT-licensed and on npm today.</p>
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
          <a href={PACK_GUIDE}>Write a pack</a>
          <a href={`${REPO}/blob/main/LICENSE`}>MIT license</a>
        </nav>
      </footer>
    </div>
  )
}
