// Whose site is this? One answer, so the next step fits: reached from a scan's report as /fork#<the scan's link token>.
// Nothing is stored here: the answer goes on, in the fragment, to the waitlist (which stores it) or to an email the
// visitor sends. fork.ts reads the scan's site and must-haves from the API and draws the pictures.
import type { Metadata } from 'next'
import { Chrome } from '../_ui/chrome.tsx'
import { Footer } from '../_ui/footer.tsx'
import { Nav } from '../_ui/nav.tsx'
import { ForkScript } from './script.tsx'

export const metadata: Metadata = {
  title: 'Whose site is this? just-standards',
  description: 'Tell us whose site you just checked, and we show what comes next for you: a watch for your sites, your clients’ sites or your own product.',
  robots: { index: false },
}

const ANSWERS = [
  {
    value: 'mine',
    name: 'Mine, I build it',
    line: 'Nothing ships below the latest standard: every deploy checked, failures fixed as pull requests.',
    title: 'Watch it and gate your previews',
    text: 'Nothing ships below the latest standard: every deploy checked, failures fixed as pull requests. Connect the repository and each pull request with a preview is checked against the standard before it merges.',
  },
  {
    value: 'client',
    name: "A client's",
    line: "Every site you've shipped stays up to the latest standard, and your clients see the proof every month.",
    title: 'Watch all your client sites',
    text: "Every site you've shipped stays up to the latest standard, and your clients see the proof every month. The founding offer: the first 3 sites at €5 a month, then €9, with your studio's name on the reports from 5 sites.",
  },
  {
    value: 'prospect',
    name: "A prospect's",
    line: "Scan the site of someone you'd like to work with, and share a result with your name on it.",
    title: 'Share a result with your name on it',
    text: "Scan a prospect's site and get a result you can share with your name on it, without a watch. Prospect scans come with the studio plan from 5 sites. Join the waitlist and we write when it opens.",
  },
  {
    value: 'built-by-someone-else',
    name: 'Mine, someone else builds it',
    line: 'Send this report to whoever maintains your site.',
    title: 'Send this to whoever maintains your site',
    text: "They get the report with the evidence for each finding. You don't need to do anything else; there's no waitlist to join.",
  },
] as const

export default function Fork() {
  return (
    <>
      <Nav />
      <main id="main">
        <section className="section fk" aria-labelledby="fk-title">
          <span className="eyebrow">
            <i />
            Your report
          </span>
          <h1 id="fk-title" className="section-title">
            Whose site is this?
          </h1>
          <p className="section-lede">One answer, so we show you the right next step. Nothing is stored until you join the waitlist.</p>

          {/* without scripts this is a plain get to the waitlist with the answer alone: the site's address stays out of the query */}
          <form className="panel panel-wide fk-panel" action="/waitlist" method="get" data-fork>
            <div className="fk-site" data-site hidden>
              <figure className="fk-frame">
                <div className="fk-bar" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <span data-frame-host />
                </div>
                <div className="fk-shot" data-shot aria-hidden="true" />
              </figure>
              <div className="fk-site-text">
                <span className="fk-site-label">The site</span>
                <strong className="fk-site-url" data-site-url />
                <span className="fk-site-sum" data-site-sum />
              </div>
            </div>

            <label className="fk-url" data-url-field>
              <span>Address of the site</span>
              <input type="url" inputMode="url" autoComplete="off" placeholder="https://example.com" data-url-input />
            </label>

            <fieldset className="fk-set">
              <legend className="sr-only">Whose site is this?</legend>
              <div className="fk-cards">
                {ANSWERS.map((answer, i) => (
                  <label className="fk-card" key={answer.value}>
                    <input className="fk-radio" type="radio" name="site" value={answer.value} required={i === 0} />
                    <span className="fk-box">
                      <span className="fk-pic" data-pic={answer.value} aria-hidden="true" />
                      <span className="fk-tick" aria-hidden="true" />
                      <span className="fk-meta">
                        <span className="fk-name">{answer.name}</span>
                        <span className="fk-num" aria-hidden="true">
                          {String(i + 1).padStart(2, '0')}
                        </span>
                      </span>
                      <span className="fk-next-line">{answer.line}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="fk-next" data-next>
              <div className="fk-stage" data-stage aria-hidden="true" />
              <div className="fk-copy">
                <div className="fk-answers" aria-live="polite">
                  <p className="fk-hint" data-hint>
                    Choose an answer to see what comes next.
                  </p>
                  {ANSWERS.map(answer => (
                    <div className="fk-answer" data-answer={answer.value} hidden key={answer.value}>
                      <h2 className="fk-next-title">{answer.title}</h2>
                      <p>{answer.text}</p>
                    </div>
                  ))}
                </div>
                <div className="fk-actions">
                  <a className="btn btn-ink" data-share href="mailto:" hidden>
                    Send the report
                  </a>
                  <button className="btn btn-primary" type="submit" data-join>
                    <span data-join-label>Join the waitlist</span>
                  </button>
                  <a className="btn btn-ghost" href="/scan" data-back hidden>
                    Back to the report
                  </a>
                </div>
              </div>
            </div>
          </form>
        </section>
      </main>
      <Footer />
      <Chrome />
      <ForkScript />
    </>
  )
}
