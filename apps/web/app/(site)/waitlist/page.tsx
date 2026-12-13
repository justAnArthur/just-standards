// The waitlist (DESIGN.md §6, forms): one short form that stores a sign-up (POST /api/waitlist, src/waitlist). With
// scripts, waitlist.ts sends it and shows the done card only once it is stored; without, the form posts and the API
// sends the visitor back here with ?sent=1 or ?error=<code>. ?site=<answer> (the fork page without scripts) picks the
// answer; a site's address only ever comes in the fragment, never the query.
import type { Metadata } from 'next'
import { CONSENT_TEXT, CONSENT_VERSION } from '../../../src/waitlist/index.ts'
import { Chrome } from '../_ui/chrome.tsx'
import { Footer } from '../_ui/footer.tsx'
import { Nav } from '../_ui/nav.tsx'
import { WaitlistScript } from './script.tsx'

export const metadata: Metadata = {
  title: 'Join the waitlist: just-standards',
  description:
    'Join the waitlist for the paid watch, and reserve a founding spot if you want one: your first 3 sites at €5 a month for 12 months. No payment now.',
}

/** What the API's redirect says went wrong, for the page without scripts. */
const ERRORS: Record<string, { title: string; text: string }> = {
  invalid: {
    title: 'Check the form',
    text: 'Something in it could not be read: an email address is needed, and the website as https://example.com. Nothing was saved.',
  },
  'too-large': { title: 'That was too long', text: 'The form sent more than we accept. Nothing was saved.' },
  limit: { title: 'Too many sign-ups', text: 'Your network has sent several sign-ups in a short while. Nothing was saved; try again in an hour.' },
  unavailable: { title: "We couldn't reach the list", text: 'Nothing was saved. Try again in a few minutes.' },
}

// the skyline under the panel: one string per row, x a square, m a met one, b a not-met one, . none
const EDGE = [
  '...x.x...............x..x....x.x...............x',
  'x.....xx....xx.x..x........x.x.....x.x.x......x.',
  '.xxxx.x.m.x..xx.x.x......x...xmx..b.xbxx..xx..xx',
  'xxx.xx...x.xxxx.x...x.x...x....xx.xxxxbx.xm..xbx',
  'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
]
const EDGE_CLASS: Record<string, string | undefined> = { m: 'e-met', b: 'e-bad' }

const SITES = [
  ['mine', 'Mine, I build it'],
  ['client', "A client's"],
  ['prospect', "A prospect's"],
  ['built-by-someone-else', 'Mine, someone else builds it'],
] as const

export default async function Waitlist({ searchParams }: { searchParams: Promise<{ sent?: string; error?: string; site?: string }> }) {
  const { sent, error, site } = await searchParams
  const done = sent === '1'
  const problem = error ? (ERRORS[error] ?? ERRORS.unavailable) : undefined
  return (
    <>
      <Nav />
      <main id="main">
        <section className="section wl-section" aria-labelledby="wl-title" data-wl data-state={done ? 'success' : undefined}>
          <div className="wl-panel">
            <div className="wl-grid">
              <div className="wl-intro">
                <h1 id="wl-title" className="wl-title">
                  Join the <br />
                  waitlist
                </h1>
                <p className="wl-lede">Be first in line when the watch opens. The free scan stays free.</p>
                <div className="wl-squares" data-wl-squares aria-hidden="true" />
              </div>
              <div className="wl-col">
                <div className="wl-card" data-wl-form-card>
                  <div className="wl-banner" data-wl-network role="alert" tabIndex={-1} hidden={!problem}>
                    <p className="wl-banner-title" data-wl-network-title>
                      {problem?.title ?? "We couldn't reach the list"}
                    </p>
                    <p data-wl-network-text>{problem?.text ?? 'Nothing was saved. Your answers are still here.'}</p>
                    <button className="btn btn-ink btn-sm" type="button" data-wl-retry hidden={!!problem}>
                      Try again
                    </button>
                  </div>

                  <form className="wl-form" method="post" action="/api/waitlist" data-wl-form>
                    <fieldset className="wl-fields" data-wl-fields>
                      <legend className="sr-only">Join the waitlist</legend>
                      <input type="hidden" name="consent_version" value={CONSENT_VERSION} />

                      <div className="wl-field" data-wl-field="email">
                        <label htmlFor="wl-email">Email</label>
                        <input
                          id="wl-email"
                          name="email"
                          type="email"
                          inputMode="email"
                          autoComplete="email"
                          autoCapitalize="none"
                          spellCheck={false}
                          required
                          maxLength={254}
                          placeholder="you@studio.com"
                        />
                        <p className="wl-error" id="wl-email-error" data-wl-error role="alert" tabIndex={-1} hidden />
                      </div>

                      <div className="wl-field" data-wl-field="url">
                        <label htmlFor="wl-url">
                          Website address <span className="wl-opt">Optional</span>
                        </label>
                        <input
                          id="wl-url"
                          name="url"
                          type="url"
                          inputMode="url"
                          autoComplete="url"
                          autoCapitalize="none"
                          spellCheck={false}
                          maxLength={2048}
                          placeholder="https://example.com"
                        />
                        <p className="wl-error" id="wl-url-error" data-wl-error role="alert" tabIndex={-1} hidden />
                      </div>

                      <fieldset className="wl-field wl-fork" data-wl-field="site">
                        <legend>
                          Whose site is it? <span className="wl-opt">Optional</span>
                        </legend>
                        <div className="wl-chips">
                          {SITES.map(([value, label]) => (
                            <label className="wl-chip" key={value}>
                              <input type="radio" name="site" value={value} defaultChecked={site === value} />
                              <span>{label}</span>
                            </label>
                          ))}
                        </div>
                      </fieldset>

                      <div className="wl-founding" data-wl-founding>
                        <div className="wl-check">
                          <input id="wl-founding" name="founding" type="checkbox" value="1" aria-describedby="wl-founding-sum" />
                          <label htmlFor="wl-founding">Reserve a founding spot</label>
                        </div>
                        <p className="wl-founding-sum" id="wl-founding-sum">
                          Your first 3 sites at €5 a month for 12 months. No payment is taken now.
                        </p>
                        <details className="wl-more">
                          <summary>Terms</summary>
                          <ul>
                            <li>For the first 50 accounts, or until 28 February 2027, whichever comes first.</li>
                            <li>After the 3rd site the usual price applies: €9 a month, €7 from the 10th site, €6 from the 30th.</li>
                            <li>You can cancel any time.</li>
                          </ul>
                        </details>
                      </div>

                      <div className="wl-actions">
                        <button className="btn btn-primary wl-submit" type="submit" data-wl-submit aria-describedby="wl-consent">
                          <span data-wl-submit-label>Join the waitlist</span>
                        </button>
                        <p className="wl-status sr-only" data-wl-status role="status" />
                      </div>
                    </fieldset>
                  </form>

                  <div className="wl-fine" id="wl-consent">
                    <p>{CONSENT_TEXT}</p>{' '}
                    <details className="wl-more" data-wl-privacy>
                      <summary>What we keep</summary>
                      <ul>
                        <li>Your email, the website address if you give one, your answer about whose site it is, and whether you reserved a founding spot.</li>
                        <li>Which wording of the line above you agreed to, and when.</li>
                        <li>A keyed hash of your network address, never the address itself, used only to limit how many sign-ups one network can send.</li>
                        <li>To be taken off the list, reply to the launch email and say so.</li>
                      </ul>
                    </details>
                  </div>
                </div>

                <div className={`wl-card wl-done${done ? ' wl-show' : ''}`} id="wl-done" data-wl-done tabIndex={-1}>
                  <span className="wl-seal" aria-hidden="true">
                    <i className="sq sq-met" />
                    <i className="sq sq-met" />
                    <i className="sq sq-met" />
                  </span>
                  <h2 className="wl-done-title" data-wl-done-title>
                    You are on the list
                  </h2>
                  <p className="wl-done-lede">
                    We saved <strong data-wl-done-email>your address</strong>. When the watch opens, we email you once, at that address.{' '}
                    <span data-wl-done-url hidden>
                      We kept the website you gave us with it.
                    </span>
                  </p>
                  <p className="wl-done-founding" data-wl-done-founding hidden>
                    Your founding spot is reserved: first 3 sites at €5 a month for 12 months. No payment now.
                  </p>
                  <div className="wl-done-actions">
                    <a className="btn btn-ghost" href="/scan">
                      Scan another site
                    </a>
                  </div>
                </div>
              </div>
            </div>
            <svg className="wl-edge" viewBox="0 0 48 5" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
              {EDGE.flatMap((row, y) =>
                [...row].map((cell, x) =>
                  cell === '.' ? null : <rect key={`${x}-${y}`} x={x} y={y} width="1.02" height="1.02" className={EDGE_CLASS[cell]} />,
                ),
              )}
            </svg>
          </div>
        </section>
      </main>
      <Footer />
      <Chrome />
      <WaitlistScript />
    </>
  )
}
