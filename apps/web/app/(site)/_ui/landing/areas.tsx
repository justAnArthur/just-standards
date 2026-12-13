// 4. The six areas. Each has an interactive demo on a made-up site (example.sk: "Try it") and a check list from the
// real scans: for four of its checks, on how many of the scanned sites each was met. areas.ts makes the tabs and the demos.
import type { ReactNode } from 'react'
import { type SiteData, scanDate } from '../../_data/index.ts'
import { vars } from '../vars.ts'
import { Arrow } from '../nav.tsx'

const SEVERITY = { must: 'must-have', should: 'should-have', nice: 'nice to have' } as const

function Replay({ name }: { name: string }) {
  return (
    <button type="button" className="ax-round" data-act="replay" aria-label={`Replay the ${name} demo`}>
      <svg
        viewBox="0 0 16 16"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M2.5 8a5.5 5.5 0 1 0 1.8-4.1M2.5 2.5v3h3" />
      </svg>
    </button>
  )
}

function Switch({ act, on, children }: { act: string; on: boolean; children: ReactNode }) {
  return (
    <button type="button" className="ax-switch" role="switch" aria-checked={on} data-act={act}>
      <span className="ax-sw-l">{children}</span>
      <i className="ax-knob" aria-hidden="true" />
    </button>
  )
}

const Line = ({ w, h }: { w?: string; h?: boolean }) => <span className={h ? 'ax-ln ax-h' : 'ax-ln'} style={w ? { width: w } : undefined} aria-hidden="true" />
const Dots = () => (
  <>
    <i />
    <i />
    <i />
  </>
)

const DEMOS: Record<string, { label: string; pill: string; tile: ReactNode }> = {
  lawful: {
    label: 'Try it: A cookie banner',
    pill: 'Cookie banner',
    tile: (
      <div className="ax-card ax-win">
        <div className="ax-bar" aria-hidden="true">
          <Dots />
          <span className="ax-url">example.sk</span>
        </div>
        <div className="ax-pg">
          <Line h />
          <Line w="86%" />
          <Line w="64%" />
          <div className="ax-banner" data-in style={vars({ '--d': 0.15 })}>
            <p>We measure visits to improve the site. Your choice, either way.</p>
            <div className="ax-row2">
              <button type="button" className="ax-btn" data-act="reject">
                Reject
              </button>
              <button type="button" className="ax-btn" data-act="accept">
                Accept
              </button>
            </div>
          </div>
          <p className="ax-net" role="status">
            <i className="ax-dot" aria-hidden="true" />
            <span className="ax-net-t">Nothing tracks yet</span>
            <b className="ax-net-n">0 requests</b>
          </p>
        </div>
        <div className="ax-fine">
          <p className="ax-imprint" hidden>
            Operated by Example s.r.o. · IČO 12 345 678
          </p>
          <Switch act="imprint" on={false}>
            Show who runs the site
          </Switch>
        </div>
      </div>
    ),
  },
  found: {
    label: 'Try it: A search result and an AI answer',
    pill: 'Search and AI',
    tile: (
      <div className="ax-card ax-win">
        <div className="ax-seg" role="group" aria-label="Where the question is asked">
          <button type="button" className="ax-segb" data-act="view" data-v="search" aria-pressed="true">
            Search
          </button>
          <button type="button" className="ax-segb" data-act="view" data-v="ai" aria-pressed="false">
            AI answer
          </button>
        </div>
        <div className="ax-view" data-view="search">
          <p className="ax-q">shop websites bratislava</p>
          <div className="ax-hit">
            <span className="ax-hurl">example.sk › studio</span>
            <span className="ax-httl">Example Studio: websites for local shops</span>
            <Line w="94%" />
            <Line w="62%" />
          </div>
          <Switch act="card" on>
            Page has its own share card
          </Switch>
        </div>
        <div className="ax-view" data-view="ai" hidden>
          <p className="ax-q">Who builds shop websites in Bratislava?</p>
          <p className="ax-ans" role="status">
            <span className="ax-ans-t">
              <mark>Example Studio</mark> builds shop websites in Bratislava.
            </span>
            <span className="ax-src">example.sk</span>
          </p>
          <Switch act="crawl" on>
            AI crawlers let in
          </Switch>
        </div>
      </div>
    ),
  },
  fast: {
    label: 'Try it: A page load against its budget',
    pill: 'Load vs. budget',
    tile: (
      <div className="ax-card ax-pad">
        <div className="ax-big">
          <b className="ax-mb">0.9 MB</b>
          <span>of the 1.5 MB budget</span>
        </div>
        <div className="ax-meter" aria-hidden="true">
          <i className="ax-fill" />
          <i className="ax-over" />
          <span className="ax-budget">
            <em>1.5 MB</em>
          </span>
        </div>
        <ul className="ax-rows" aria-hidden="true">
          {(
            [
              ['HTML', 0.03, '38 KB'],
              ['Scripts', 0.16, '212 KB'],
              ['Images', 0.5, '650 KB'],
            ] as const
          ).map(([name, w, size]) => (
            <li key={name}>
              <span>{name}</span>
              <i className="ax-pb">
                <b style={vars({ '--w': w })} />
              </i>
              <span>{size}</span>
            </li>
          ))}
          <li className="ax-vid">
            <span>Video</span>
            <i className="ax-pb">
              <b style={vars({ '--w': 0.92 })} />
            </i>
            <span className="ax-vt">none</span>
          </li>
        </ul>
        <p className="ax-verdict" role="status">
          Under budget
        </p>
        <Switch act="video" on={false}>
          Add a hero video
        </Switch>
      </div>
    ),
  },
  safe: {
    label: 'Try it: Certificate and security headers',
    pill: 'Certificate and headers',
    tile: (
      <div className="ax-card ax-pad">
        <div className="ax-lock">
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <rect x="3" y="7" width="10" height="7" rx="1" />
            <path d="M5.2 7V5a2.8 2.8 0 0 1 5.6 0v2" />
          </svg>
          <span className="ax-host">https://example.sk</span>
          <span className="ax-cert">
            <i className="sq sq-met" aria-hidden="true" />
            Valid · 62 days
          </span>
        </div>
        <p className="ax-cap">Response headers · hover or press</p>
        <div className="ax-chips">
          {['Strict-Transport-Security', 'X-Content-Type-Options', 'Referrer-Policy', 'Content-Security-Policy'].map((name, i) => (
            <button key={name} type="button" className="ax-chip" role="switch" aria-checked={i !== 3} data-act="hdr" data-i={i}>
              <i className={`sq ${i !== 3 ? 'sq-met' : 'sq-not_met'}`} aria-hidden="true" />
              {name}
            </button>
          ))}
        </div>
        <p className="ax-detail" role="status">
          <b className="ax-dn">Content-Security-Policy</b>
          <span className="ax-dd">Lists where scripts may load from, so injected code can&apos;t run.</span>
        </p>
      </div>
    ),
  },
  usable: {
    label: 'Try it: A page and its keyboard focus',
    pill: 'Keyboard focus',
    tile: (
      <div className="ax-card ax-pad ax-kb">
        <div className="ax-kbhead">
          <button type="button" className="ax-key" data-act="tab" aria-label="Press Tab: move the focus to the next element">
            Tab
          </button>
          <span className="ax-hint" aria-hidden="true">
            or click an element
          </span>
        </div>
        <button type="button" className="ax-f ax-skip" data-i="0">
          Skip to content
        </button>
        <div className="ax-nav">
          <span className="ax-logo" aria-hidden="true" />
          {['Work', 'About', 'Contact'].map((name, i) => (
            <button key={name} type="button" className="ax-f ax-nl" data-i={i + 1}>
              {name}
            </button>
          ))}
        </div>
        <Line h />
        <div className="ax-form">
          <input className="ax-f ax-input" data-i="4" type="text" placeholder="Your e-mail" aria-label="Your e-mail (demo field)" autoComplete="off" />
          <button type="button" className="ax-f ax-send" data-i="5">
            Send
          </button>
        </div>
        <p className="ax-focus-s" role="status">
          Focus: nothing yet
        </p>
        <Switch act="ring" on>
          Show the focus ring
        </Switch>
      </div>
    ),
  },
  trustworthy: {
    label: 'Try it: A broken link and its 404 page',
    pill: 'Broken link',
    tile: (
      <div className="ax-card ax-win ax-trust">
        <div className="ax-bar ax-bar-nav">
          <button type="button" className="ax-back" data-act="home" aria-label="Back to the home page" disabled>
            ←
          </button>
          <span className="ax-url ax-addr">example.sk</span>
        </div>
        <div className="ax-view" data-view="home">
          <p className="ax-site">Example Studio</p>
          <p className="ax-contact">
            <span>hello@example.sk</span>
            <span>+421 900 000 000</span>
            <span>Mon to Fri, 9 to 17</span>
          </p>
          <button type="button" className="ax-link" data-act="broken">
            See our old offer <Arrow size={14} />
          </button>
        </div>
        <div className="ax-view" data-view="nf" hidden>
          <p className="ax-n404">404</p>
          <p className="ax-nfm">This page doesn&apos;t exist.</p>
          <p className="ax-nfa">
            <button type="button" className="ax-link" data-act="home">
              ← Back to home
            </button>
            <span className="ax-nfc">hello@example.sk</span>
          </p>
        </div>
        <div className="ax-fine">
          <Switch act="help" on>
            Helpful 404 page
          </Switch>
        </div>
      </div>
    ),
  },
}

const AREAS = [
  { id: 'lawful', name: 'Lawful', about: 'The duties every EU site has: who runs it, privacy, consent before tracking, terms.' },
  { id: 'found', name: 'Found', about: 'Search engines and AI answers can reach it, read it and name it correctly.' },
  { id: 'fast', name: 'Fast', about: 'It loads quickly on a phone and a normal connection, and stays light.' },
  { id: 'safe', name: 'Safe', about: 'Visitors and the domain are protected from the usual, preventable attacks.' },
  { id: 'usable', name: 'Usable', about: 'Everyone can use it: by keyboard, with a screen reader, on a small screen.' },
  { id: 'trustworthy', name: 'Trustworthy', about: 'It looks run by someone: a way to get in touch, no dead ends, no errors.' },
]

export function Areas({ data }: { data: SiteData }) {
  return (
    <section className="section" id="areas" aria-labelledby="areas-title" data-reveal>
      <span className="eyebrow">
        <i />
        What we check
      </span>
      <h2 id="areas-title" className="section-title">
        Six areas,
        <br />
        one standard.
      </h2>
      <div className="panel panel-wide">
        <div className="areas-ex" data-areas>
          <div className="area-panels">
            {AREAS.map(area => {
              const demo = DEMOS[area.id]!
              return (
                <section className="area" id={`area-${area.id}`} data-area={area.id} key={area.id}>
                  <header className="area-head">
                    <h3>{area.name}</h3>
                    <p>{area.about}</p>
                  </header>
                  <div className="ax-body">
                    <div className="ax-stage" data-demo={area.id} role="group" aria-label={demo.label}>
                      <div className="ax-tile">{demo.tile}</div>
                      <div className="ax-foot">
                        <span className="ax-pill">{demo.pill}</span>
                        <Replay name={area.name} />
                      </div>
                    </div>
                    <div className="ax-side">
                      <ul className="chk">
                        {(data.areas[area.id] ?? []).map((check, i) => {
                          const mostly = check.met * 2 < check.measured ? 'not_met' : 'met'
                          return (
                            <li key={check.item} style={vars({ '--d': (0.5 + i * 0.12).toFixed(2) })}>
                              <i className={`sq sq-${mostly}`} aria-hidden="true" />
                              <span className="chk-t">
                                <span className="sr-only">{mostly === 'met' ? 'Mostly met: ' : 'Mostly not met: '}</span>
                                {check.title}
                                <span className="chk-n">
                                  met on {check.met} of {check.measured} sites scanned
                                </span>
                              </span>
                              <span className={`tag tag-${check.severity}`}>{SEVERITY[check.severity]}</span>
                            </li>
                          )
                        })}
                      </ul>
                      <a className="ax-more" href="/scan">
                        Scan a site for every check in {area.name} <Arrow size={14} />
                      </a>
                    </div>
                  </div>
                </section>
              )
            })}
          </div>
        </div>
      </div>
      <p className="after-panel muted">
        Check lists: real scans of {data.scanned} sites on {scanDate(data)}. The demos show a made-up site. The standard grows: new checks land as laws, search
        and AI change, and every report says which version it used.
      </p>
    </section>
  )
}
