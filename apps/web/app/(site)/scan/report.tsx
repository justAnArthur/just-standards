'use client'
// The scan, then its report in place (DESIGN.md §7). Reads the URL's fragment: `#url=<address>` starts a scan (POST
// /api/scans) and puts the link's token in the fragment instead; `#<token>` follows it (GET /api/scans/status every two
// seconds, its `landed` results filling the areas as they come) and renders the result (GET /api/scans/result, the v1
// contract) when it is done. The token is sent only as `Authorization: Bearer`. Every refusal of the API is a state of
// this page. Nothing here is sample data: before a result exists the blocks are pending, never filled with examples.
import { type FormEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ScanResult } from '../../../src/scans/index.ts'
import { parseSite, type Site } from '../_client/transition.ts'

type State = 'met' | 'not_met' | 'manual' | 'couldnt_measure'
type LandedState = State | 'na'
type Finding = ScanResult['findings'][number]
type Basis = Finding['basis']
type Severity = Finding['severity']
type Landed = { item: string; state: LandedState }
type Phase = 'idle' | 'starting' | 'scan' | 'settle' | 'done' | 'error'
interface Failure {
  title: string
  lead: string
  detail: string[]
  /** What to put in the address field, if the visitor can try again with another address. */
  address?: string
  /** Where "Try again" goes. */
  retry?: string
}

const AREA_ORDER = ['lawful', 'found', 'fast', 'safe', 'usable', 'trustworthy', 'converts', 'built-well']
const AREA_NAME: Record<string, string> = {
  lawful: 'Lawful',
  found: 'Found',
  fast: 'Fast',
  safe: 'Safe',
  usable: 'Usable',
  trustworthy: 'Trustworthy',
  converts: 'Converts',
  'built-well': 'Built well',
}
const STATE_WORD: Record<State, string> = { met: 'met', not_met: 'not met', manual: 'needs a manual review', couldnt_measure: "couldn't measure" }
const SEVERITY: Record<Severity, string> = { must: 'Must-have', should: 'Should-have', nice: 'Nice to have' }
const SOURCE_TYPE: Record<string, string> = { law: 'Law', regulator: 'Regulator', spec: 'Spec', 'official-docs': 'Official docs' }
const SIGNAL: Record<string, string> = { domain: 'Domain', language: 'Language', currency: 'Currency', imprint: 'Imprint' }
const WEIGHT: Record<string, number> = { must: 3, should: 2, nice: 1 }
const SEV_RANK: Record<Severity, number> = { must: 0, should: 1, nice: 2 }
const STATE_ORDER: State[] = ['not_met', 'couldnt_measure', 'manual', 'met']
const POLL_MS = 2000
const TOKEN = /^[A-Za-z0-9_-]{16,200}$/

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const minutes = (seconds: number) => (seconds < 90 ? 'a minute' : `${Math.ceil(seconds / 60)} minutes`)

/** The score: 100 × weight of what is met ÷ weight of everything measured; manual, couldn't measure and n/a left out. */
function scoreOf(states: { severity: string; state: string }[]) {
  const measured = states.filter(f => f.state === 'met' || f.state === 'not_met')
  const met = measured.filter(f => f.state === 'met').reduce((n, f) => n + (WEIGHT[f.severity] ?? 1), 0)
  const all = measured.reduce((n, f) => n + (WEIGHT[f.severity] ?? 1), 0)
  return { met, all, score: all ? Math.round((100 * met) / all) : 0, must: states.filter(f => f.state === 'not_met' && f.severity === 'must').length }
}

const authed = (token: string) => ({ headers: { authorization: `Bearer ${token}` }, cache: 'no-store' as const })
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const errorOf = async (response: Response) => {
  try {
    const body = (await response.json()) as { error?: unknown; limit?: unknown }
    return { error: typeof body.error === 'string' ? body.error : undefined, limit: typeof body.limit === 'string' ? body.limit : undefined }
  } catch {
    return {}
  }
}

export function ScanReport({ items, children }: { items: Record<string, { area: string; severity: string }>; children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [site, setSite] = useState<Site | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [landed, setLanded] = useState<Landed[]>([])
  const [expires, setExpires] = useState<string | null>(null)
  const [result, setResult] = useState<ScanResult | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  const [message, setMessage] = useState('')
  const run = useRef(0)
  const live = useRef<HTMLDivElement>(null)

  // the page's one polite live region (DESIGN.md §9)
  const say = useCallback((text: string) => {
    if (live.current) live.current.textContent = text
  }, [])

  const fail = useCallback(
    (f: Failure) => {
      setFailure(f)
      setPhase('error')
      say(`${f.title}. ${f.lead}`)
    },
    [say],
  )

  const follow = useCallback(
    async (id: string, generation: number) => {
      setToken(id)
      setPhase(current => (current === 'idle' || current === 'starting' ? 'scan' : current))
      let misses = 0
      while (run.current === generation) {
        let response: Response
        try {
          response = await fetch('/api/scans/status', authed(id))
        } catch {
          if (++misses < 4) {
            await sleep(POLL_MS)
            continue
          }
          return fail({
            title: 'We lost the connection',
            lead: 'This page could not reach our server, so it stopped following the scan. The scan itself may still be running.',
            detail: ['Check your connection, then reload this page: the link in the address bar still opens the scan.'],
            retry: `/scan#${id}`,
          })
        }
        if (run.current !== generation) return
        if (response.status === 404)
          return fail({
            title: 'No scan at this link',
            lead: (await errorOf(response)).error ?? 'The link may have expired: results are kept 30 days.',
            detail: ['A scan link opens its result for 30 days, then the result is deleted.'],
            address: '',
          })
        if (!response.ok) {
          if (++misses < 4) {
            await sleep(POLL_MS)
            continue
          }
          return fail({ title: "We couldn't follow the scan", lead: `Our server answered ${response.status}.`, detail: [], retry: `/scan#${id}` })
        }
        misses = 0
        const status = (await response.json()) as { state: string; url: string; expires_at: string; landed: Landed[]; error?: string }
        setSite(parseSite(status.url))
        setExpires(status.expires_at)
        setLanded(status.landed)
        if (status.state === 'failed')
          return fail({
            title: 'The scan stopped',
            lead: status.error ? sentence(status.error) : 'The scan stopped before it finished, so there is no report.',
            detail: ['Nothing is wrong on your side of this page. The site may have been down for a moment, or turned our visitor away.'],
            address: status.url,
            retry: `/scan#url=${encodeURIComponent(status.url)}`,
          })
        if (status.state === 'done') {
          const answer = await fetch('/api/scans/result', authed(id))
          if (run.current !== generation) return
          if (answer.status === 200) {
            setResult((await answer.json()) as ScanResult)
            setPhase('settle')
            say('Report ready.')
            return
          }
          if (answer.status === 422) {
            const { error } = await errorOf(answer)
            return fail({ title: 'The scan stopped', lead: error ? sentence(error) : 'There is no report.', detail: [], address: status.url })
          }
          if (answer.status === 404)
            return fail({ title: 'No scan at this link', lead: 'The link may have expired: results are kept 30 days.', detail: [], address: '' })
        }
        await sleep(POLL_MS)
      }
    },
    [fail, say],
  )

  const start = useCallback(
    async (raw: string, generation: number) => {
      const next = parseSite(raw)
      if (!next)
        return fail({
          title: "That doesn't look like a web address",
          lead: 'We could not read a website from what was entered, so nothing was scanned.',
          detail: [
            'A full address of a public website, like https://your-site.com or just your-site.com. We scan http and https pages only, and the name needs a domain ending such as .com or .org.',
            raw ? `What we received: "${raw.slice(0, 120)}"` : 'No address came with this page.',
          ],
          address: raw,
        })
      setSite(next)
      setPhase('starting')
      say(`Starting a scan of ${next.host}.`)
      let response: Response
      try {
        response = await fetch('/api/scans', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: next.href }) })
      } catch {
        return fail({
          title: "We couldn't reach our server",
          lead: 'The scan did not start: this page could not reach us.',
          detail: ['Check your connection and try again.'],
          address: next.href,
          retry: `/scan#url=${encodeURIComponent(next.href)}`,
        })
      }
      if (run.current !== generation) return
      if (response.status === 202) {
        const { id } = (await response.json()) as { id: string }
        // the token replaces the address in the fragment: the link to this result, never sent to a server in a URL
        history.replaceState(null, '', `/scan#${id}`)
        say('The scan started.')
        return follow(id, generation)
      }
      const { error, limit } = await errorOf(response)
      const wait = Number(response.headers.get('retry-after'))
      const later = Number.isFinite(wait) && wait > 0 ? `Try again in ${minutes(wait)}.` : 'Try again later.'
      const retry = `/scan#url=${encodeURIComponent(next.href)}`
      if (response.status === 400)
        return fail({ title: "We can't scan that address", lead: error ? sentence(error) : 'The address was refused.', detail: [], address: next.href })
      if (response.status === 413) return fail({ title: 'That address is too long', lead: 'The request was too large to read.', detail: [], address: '' })
      if (response.status === 429)
        return fail({
          title:
            limit === 'host' ? 'This site was scanned a moment ago' : limit === 'daily' ? "Today's free scans are used up" : "You've started several scans",
          lead: error ? sentence(error) : 'A limit on free scans was reached.',
          detail: [
            limit === 'host'
              ? 'One site is scanned once in a while, whoever asks, so a scan is never a load on it.'
              : limit === 'daily'
                ? 'Free scans have a daily total, counted in UTC days.'
                : 'Each visitor can start a few scans an hour.',
            later,
          ],
          address: next.href,
          retry,
        })
      return fail({
        title: "Scans can't start right now",
        lead: error ? sentence(error) : `Our server answered ${response.status}.`,
        detail: ['Nothing was scanned. Try again in a few minutes.'],
        address: next.href,
        retry,
      })
    },
    [fail, follow, say],
  )

  // the fragment says what to do: start a scan, follow one, or ask for an address
  useEffect(() => {
    const read = () => {
      const hash = decodeURIComponent(location.hash.slice(1))
      // a section of the report, not a scan (links to sections scroll without touching the fragment, see below)
      if (hash.startsWith('s-')) return
      const generation = ++run.current
      setResult(null)
      setLanded([])
      setFailure(null)
      setToken(null)
      if (!hash) {
        setSite(null)
        setPhase('idle')
      } else if (hash.startsWith('url=')) void start(hash.slice(4), generation)
      else if (TOKEN.test(hash)) void follow(hash, generation)
      else
        fail({
          title: 'No scan at this link',
          lead: 'The link is not complete.',
          detail: ['A scan link ends in a long code after the #. Copy the whole link.'],
          address: '',
        })
    }
    // links to a section scroll to it and leave the fragment alone: the fragment is the result's link
    const toSection = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href^="#s-"]')
      if (!link) return
      event.preventDefault()
      document.getElementById(link.hash.slice(1))?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    }
    read()
    addEventListener('hashchange', read)
    document.addEventListener('click', toSection)
    return () => {
      run.current++
      removeEventListener('hashchange', read)
      document.removeEventListener('click', toSection)
    }
  }, [start, follow, fail])

  // the page's phase, on the page and the document (result.css reads both)
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('[data-rs]')
    if (root) root.dataset.phase = phase === 'starting' ? 'scan' : phase
    document.documentElement.classList.toggle('rs-scan', phase === 'starting' || phase === 'scan')
    if (phase !== 'settle') return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const timer = setTimeout(() => setPhase('done'), reduced ? 0 : 900)
    return () => clearTimeout(timer)
  }, [phase])

  // the title of the tab follows the page
  useEffect(() => {
    const host = site?.host
    document.title =
      phase === 'error' && failure
        ? `${failure.title}: just-standards`
        : result && host
          ? `Scan report: ${host} | just-standards`
          : host
            ? `Scanning ${host}: just-standards`
            : 'Scan a site: just-standards'
  }, [phase, site, result, failure])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const input = event.currentTarget.querySelector('input')
    const next = parseSite(input?.value)
    if (!next) {
      setMessage('Enter a full web address, like your-site.com.')
      input?.setAttribute('aria-invalid', 'true')
      input?.focus()
      return
    }
    setMessage('')
    input?.removeAttribute('aria-invalid')
    location.hash = `url=${encodeURIComponent(next.href)}`
  }

  const scanning = phase === 'starting' || phase === 'scan'
  const findings = useMemo(() => result?.findings ?? [], [result])
  const live_ = useMemo(() => {
    if (result) return scoreOf(findings)
    return scoreOf(landed.map(l => ({ state: l.state, severity: items[l.item]?.severity ?? 'nice' })))
  }, [result, findings, landed, items])
  const known = Object.keys(items).length
  const progress = result ? 1 : known ? Math.min(1, landed.length / known) : 0
  const areaIds = result
    ? result.areas.map(a => a.id)
    : AREA_ORDER.filter(area => Object.values(items).some(item => item.area === area) && area !== 'built-well')

  return (
    <>
      <div className="sr-only" role="status" aria-live="polite" ref={live} />
      <Head phase={phase} site={site} result={result} failure={failure} token={token} expires={expires} score={live_} />
      <div className="rs-stage" data-stage>
        <div className="rs-status" data-status>
          <p className="rs-status-now">
            {result
              ? `${plural(findings.length + result.not_applicable.length, 'check')} read across ${plural(result.areas.length, 'area')}, from the outside.`
              : phase === 'starting'
                ? 'Starting the scan…'
                : scanning
                  ? landed.length
                    ? `${plural(landed.length, 'check')} read so far. Each area below fills in as its results come in.`
                    : 'Waiting for the first results. A scan reads the site at a gentle pace and can take a few minutes.'
                  : phase === 'idle'
                    ? 'Paste an address to scan its public pages.'
                    : ''}
          </p>
          <div className="rs-b-bar" aria-hidden="true">
            <i style={{ ['--p' as string]: `${Math.round(progress * 100)}%` }} />
          </div>
        </div>

        {failure && phase === 'error' && (
          <section className="rs-error" aria-labelledby="rs-error-t">
            <h2 id="rs-error-t">What happened</h2>
            <div className="rs-error-body">
              {failure.detail.map(line => (
                <p key={line}>{line}</p>
              ))}
            </div>
            <div className="rs-err-actions">
              {failure.retry && (
                <a className="btn btn-primary" href={failure.retry}>
                  Try again
                </a>
              )}
              {failure.address !== undefined && (
                <a className="btn btn-ghost" href="#rs-url" onClick={event => (event.preventDefault(), document.getElementById('rs-url')?.focus())}>
                  Use another address
                </a>
              )}
            </div>
          </section>
        )}

        {(phase === 'idle' || (phase === 'error' && failure?.address !== undefined)) && (
          <>
            <form className="scan rs-form" action="/scan" method="get" onSubmit={submit} noValidate>
              <label className="sr-only" htmlFor="rs-url">
                Website address
              </label>
              <input
                id="rs-url"
                type="url"
                inputMode="url"
                autoComplete="url"
                placeholder="https://your-site.com"
                required
                defaultValue={failure?.address ?? ''}
                aria-describedby="rs-url-msg"
              />
              <button className="btn btn-primary" type="submit">
                Check the site
              </button>
            </form>
            <p className="tr-line">
              <span className="tr-msg" id="rs-url-msg" role="alert" hidden={!message}>
                {message}
              </span>
            </p>
            <noscript>
              <p className="rs-lead">The scan runs in your browser: it needs JavaScript to start and to show the result.</p>
            </noscript>
          </>
        )}

        {phase !== 'idle' && phase !== 'error' && <Bento result={result} score={live_} expires={expires} />}
      </div>

      {phase !== 'idle' && phase !== 'error' && (
        <>
          <div className="rs-body">
            <Rail ids={areaIds} result={result} />
            <div className="rs-secs">
              {result ? (
                <Findings result={result} />
              ) : (
                areaIds.map(id => <PendingArea key={id} id={id} landed={landed.filter(l => items[l.item]?.area === id)} />)
              )}
            </div>
          </div>
          {children}
          <End site={site} token={token} pending={!result} />
          {result && phase === 'done' && <Reading />}
        </>
      )}
    </>
  )
}

function Head(props: {
  phase: Phase
  site: Site | null
  result: ScanResult | null
  failure: Failure | null
  token: string | null
  expires: string | null
  score: ReturnType<typeof scoreOf>
}) {
  const { phase, site, result, failure, expires, score } = props
  const host = site?.host ?? ''
  const [label, setLabel] = useState('Share link')
  const share = async () => {
    let copied = true
    try {
      // the whole link, its fragment included: the fragment is what opens this result
      await navigator.clipboard.writeText(location.href)
    } catch {
      copied = false
    }
    setLabel(copied ? 'Link copied' : 'Could not copy')
    setTimeout(() => setLabel('Share link'), 2200)
  }
  const title = result
    ? `This site scores ${score.score} out of 100, and ${score.must} ${score.must === 1 ? 'must-have is' : 'must-haves are'} not met.`
    : phase === 'error' && failure
      ? failure.title
      : phase === 'idle'
        ? 'Scan a website.'
        : // holds the report sentence's size while the scan sentence shows
          'This site scores 00 out of 100, and 00 must-haves are not met.'
  const lead = result
    ? `A free scan read public pages of ${host} from the outside and measured them against just-standards ${result.standard.version}. Below is what it found, the evidence for each finding and the source it rests on. Evidence, not a verdict.`
    : phase === 'error' && failure
      ? failure.lead
      : phase === 'idle'
        ? "Paste an address. We open its public pages the way a visitor's browser does, check law, search, speed, safety, usability and trust, and show the evidence for each finding. Free, no account."
        : 'We read the public pages the way a visitor would, area by area. Each block below fills in when we have the evidence for it.'
  const waitlist = site ? `/waitlist#url=${encodeURIComponent(site.href)}` : '/waitlist'
  return (
    <header className="rs-head" aria-labelledby="rs-title">
      <div className="rs-head-grid">
        <div className="rs-head-in">
          <p className="rs-kicker">
            <i className={`sq sq-${phase === 'error' ? 'not_met' : 'met'}`} aria-hidden="true" />
            <span>{phase === 'error' ? 'Scan stopped' : result ? 'Scan of' : phase === 'idle' ? 'Free scan' : 'Scanning'}</span>
            {site && (
              <a className="rs-site" href={site.href} rel="noopener noreferrer">
                {site.shown}
              </a>
            )}
          </p>
          <h1 className="rs-title" id="rs-title">
            <span data-title>{title}</span>
            <span className="rs-t-scan" aria-hidden={phase !== 'scan' && phase !== 'starting'}>
              {host ? `Checking ${host}…` : ''}
            </span>
          </h1>
          <p className="rs-lead">
            <span data-lead>{lead}</span>
            <span className="rs-t-scan" aria-hidden="true">
              {phase === 'scan' || phase === 'starting'
                ? 'We read the public pages the way a visitor would, area by area. Each block below fills in when we have the evidence for it.'
                : ''}
            </span>
          </p>
          {phase !== 'idle' && (
            <>
              <div className="rs-cta-row rs-hold" inert={!result}>
                <a className="btn btn-primary" href={waitlist}>
                  Join the waitlist to get the fix prompts
                </a>
                <div className="rs-actions" role="group" aria-label="Report actions">
                  <button className="rs-quiet" type="button" onClick={() => window.print()}>
                    Print / save as PDF
                  </button>
                  <button className="rs-quiet" type="button" onClick={() => void share()}>
                    <span>{label}</span>
                  </button>
                </div>
              </div>
              <dl className="rs-meta rs-hold" inert={!result}>
                <div>
                  <dt>Report</dt>
                  <dd>{expires ? `Free scan, kept until ${day(expires)}` : 'Free scan, kept 30 days'}</dd>
                </div>
                <div>
                  <dt>Method</dt>
                  <dd>Public pages, read from outside</dd>
                </div>
                <div>
                  <dt>Written for</dt>
                  <dd>The person who runs the site</dd>
                </div>
              </dl>
            </>
          )}
        </div>
      </div>
    </header>
  )
}

const squares = (filled: number, total: number, on: string, off: string) =>
  Array.from({ length: total }, (_, i) => <i key={i} className={i < filled ? on : off} />)

function Bento({ result, score, expires }: { result: ScanResult | null; score: ReturnType<typeof scoreOf>; expires: string | null }) {
  const pend = result ? undefined : ''
  const jur = result?.jurisdiction
  return (
    <section className="rs-bento" aria-labelledby="rs-sum-t">
      <h2 className="sr-only" id="rs-sum-t">
        Summary
      </h2>
      <div className="rs-tile rs-t-score" data-pend={pend}>
        <p className="rs-tl">{result ? 'Score' : 'Score so far'}</p>
        <p className="rs-score">
          <span className="rs-score-n">{score.score}</span>
          <span className="rs-score-of">/ 100</span>
        </p>
        <div className="rs-score-grid" aria-hidden="true">
          {squares(score.score, 100, 'rs-on', 'rs-off')}
        </div>
        <p className="rs-tile-s">Each finding counts by how much it matters, so a must-have weighs more than a nice-to-have.</p>
        <details className="rs-disc rs-disc-dark">
          <summary className="rs-disc-sum">
            How the score is counted
            <span className="rs-chev" aria-hidden="true" />
          </summary>
          <div className="rs-disc-body">
            <div className="rs-disc-in">
              <p>Every finding that was measured counts by its weight: a must-have 3, a should-have 2, anything lower 1.</p>
              <p className="rs-formula">score = 100 × weight of what is met ÷ weight of everything measured</p>
              <p>
                Here that is 100 × {score.met} ÷ {score.all}, rounded: <strong>{score.score}</strong>.
              </p>
              <p>
                Findings that need a manual review, could not be measured or do not apply to the site are left out of both sides, so they neither help nor hurt.
              </p>
            </div>
          </div>
        </details>
      </div>

      <div className="rs-tile rs-t-must" data-pend={pend}>
        <p className="rs-tl">Must-haves not met</p>
        <p className="rs-must-n">{score.must}</p>
        <div className="rs-must-sq" aria-hidden="true">
          {squares(score.must, score.must, 'rs-on', 'rs-wait')}
        </div>
        <p className="rs-tile-s">
          What the law, or a hard rule of search, safety or access, asks for.{' '}
          <a className="link" href="#s-fix-first">
            Go to them
          </a>
        </p>
      </div>

      <div className="rs-tile rs-t-jur" data-pend={pend} inert={!result}>
        <p className="rs-tl">Jurisdiction</p>
        {jur && (
          <>
            <p className="rs-jur-v">
              {jur.applied.map(a => a.toUpperCase()).join(', ')} <span className="rs-tag">How sure: {sentence(jur.confidence)}</span>
            </p>
            <p className="rs-tile-s">{sentence(jur.note)}.</p>
            <details className="rs-disc">
              <summary className="rs-disc-sum">
                Why this was applied
                <span className="rs-chev" aria-hidden="true" />
              </summary>
              <div className="rs-disc-body">
                <div className="rs-disc-in">
                  <ul className="rs-signals">
                    {jur.detected_from.map(d => (
                      <li key={d.signal}>
                        <span className="rs-sig-k">{SIGNAL[d.signal] ?? d.signal}</span>
                        <span className="rs-sig-v">{d.value ? <code>{d.value}</code> : <span className="muted">none found</span>}</span>
                        <span className="rs-sig-r">{sentence(d.reading)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </details>
          </>
        )}
      </div>

      <div className="rs-tile rs-t-date" data-pend={pend}>
        <p className="rs-tl">Checked on</p>
        <p className="rs-val">{result ? day(result.checked_at) : '—'}</p>
        <p className="rs-tile-s">just-standards {result?.standard.version}</p>
      </div>

      <div className="rs-tile rs-t-pages" data-pend={expires ? undefined : ''}>
        <p className="rs-tl">Kept until</p>
        <p className="rs-val">{expires ? day(expires) : '—'}</p>
        <p className="rs-tile-s">Then deleted, with its link</p>
      </div>
    </section>
  )
}

function Rail({ ids, result }: { ids: string[]; result: ScanResult | null }) {
  const notMet = (area: string) => result?.findings.filter(f => f.area === area && f.state === 'not_met' && f.severity !== 'must').length ?? 0
  const rows: [string, string, number][] = [
    ['fix-first', 'Fix first', result ? scoreOf(result.findings).must : 0],
    ...ids.map(id => [id, AREA_NAME[id] ?? id, notMet(id)] as [string, string, number]),
    ['more', 'Not applicable', 0],
  ]
  return (
    <nav className="rs-rail" aria-label="Sections of this report" data-rail>
      <ol>
        {rows.map(([id, name, n]) => (
          <li key={id} style={{ ['--p' as string]: 0 }}>
            <a className="rs-rail-a" href={`#s-${id}`}>
              <span className="rs-rail-name">{name}</span>
              {n > 0 && (
                <span className="rs-rail-n">
                  {n}
                  <span className="sr-only"> to look at</span>
                </span>
              )}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  )
}

const Sq = ({ state }: { state: LandedState }) => (state === 'na' ? null : <i className={`sq sq-${state}`} aria-hidden="true" />)

function Strip({ states }: { states: LandedState[] }) {
  const shown = states.filter((s): s is State => s !== 'na').sort((a, b) => STATE_ORDER.indexOf(a) - STATE_ORDER.indexOf(b))
  return (
    <span className="rs-strip" aria-hidden="true">
      {shown.map((s, i) => (
        <Sq key={i} state={s} />
      ))}
    </span>
  )
}

function Section(props: {
  id: string
  label: string
  claim: string
  sub?: string
  strip?: LandedState[]
  status?: string
  pending?: boolean
  children: ReactNode
}) {
  return (
    <section className="rs-sec" id={`s-${props.id}`} aria-labelledby={`s-${props.id}-t`} data-sec data-name={props.label}>
      <div className="rs-sec-head">
        <p className="rs-sec-label">
          {props.label}
          {props.strip?.length ? (
            <>
              {' '}
              <Strip states={props.strip} />
            </>
          ) : null}
          <span className="rs-sec-st" data-run={props.status === 'Reading…' ? '' : undefined}>
            {props.status ?? ''}
          </span>
        </p>
        <h2 className="rs-h" id={`s-${props.id}-t`}>
          {props.claim}
        </h2>
        {props.sub && <p className="rs-sec-sub">{props.sub}</p>}
      </div>
      <div className="rs-rows">{props.children}</div>
    </section>
  )
}

/** An area while the scan runs: its results so far as squares; its rows wait for the report. */
function PendingArea({ id, landed }: { id: string; landed: Landed[] }) {
  const name = AREA_NAME[id] ?? id
  return (
    <Section
      id={id}
      label={name}
      claim={`${name}: waiting for results.`}
      strip={landed.map(l => l.state)}
      status={landed.length ? `${landed.length} read` : 'Waiting'}
    >
      <p className="rs-empty" data-pend="">
        <span>Rows appear when the report is ready.</span>
      </p>
    </Section>
  )
}

function BasisView({ basis }: { basis: Basis }) {
  if (basis.kind === 'practice')
    return (
      <p className="rs-practice">
        <span className="rs-tag rs-tag-type">Practice</span>
        {basis.why}
      </p>
    )
  return (
    <ul className="rs-sources">
      {basis.sources.map(s => (
        <li key={s.url + s.title}>
          <span className="rs-tag rs-tag-type">{SOURCE_TYPE[s.type] ?? s.type}</span>
          <a className="link" href={s.url} rel="noopener noreferrer">
            {s.title}
          </a>
        </li>
      ))}
    </ul>
  )
}

const LockIcon = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
    <path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2M3.5 7h9v6.5h-9z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
  </svg>
)

function FindingRow({ f, states, waitlist }: { f: Finding; states: ScanResult['states']; waitlist: string }) {
  return (
    <details className={`rs-f rs-st-${f.state}`} data-area={f.area}>
      <summary className="rs-f-sum">
        <span className="rs-state">
          <Sq state={f.state} />
          {sentence(states[f.state] ?? STATE_WORD[f.state])}
        </span>
        <span className="rs-f-title">{f.title}</span>
        <span className={`rs-tag rs-sev rs-sev-${f.severity}`}>{SEVERITY[f.severity]}</span>
        <span className="rs-f-area">{AREA_NAME[f.area] ?? f.area}</span>
        <span className="rs-chev" aria-hidden="true" />
      </summary>
      <div className="rs-f-body">
        <div className="rs-f-in">
          <p className="rs-label">Evidence</p>
          <p className="rs-evidence">{sentence(f.evidence)}</p>
          <p className="rs-label">Basis</p>
          <BasisView basis={f.basis} />
          <p className="rs-item">
            <code>{f.item}</code>
          </p>
          {f.state === 'not_met' && (
            <div className="rs-lock">
              <span className="rs-lock-ic">
                <LockIcon />
              </span>
              <div className="rs-lock-txt">
                <p className="rs-lock-t">
                  Fix prompt <span className="rs-tag">For registered users</span>
                </p>
                <span className="rs-lock-bars" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <p className="rs-lock-s">
                  A ready-to-run brief for your coding agent, written for this finding.{' '}
                  <a className="link" href={waitlist}>
                    Join the waitlist to get the fix prompts
                  </a>
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </details>
  )
}

function Findings({ result }: { result: ScanResult }) {
  const waitlist = `/waitlist#url=${encodeURIComponent(result.url)}`
  const bySeverity = (a: Finding, b: Finding) => SEV_RANK[a.severity] - SEV_RANK[b.severity]
  const mustNotMet = result.findings.filter(f => f.state === 'not_met' && f.severity === 'must')
  const row = (f: Finding) => <FindingRow key={f.item} f={f} states={result.states} waitlist={waitlist} />
  const na = new Map<string, string[]>()
  for (const n of result.not_applicable) na.set(n.reason, [...(na.get(n.reason) ?? []), n.title])
  return (
    <>
      <Section
        id="fix-first"
        label="Fix first"
        claim={mustNotMet.length ? `${plural(mustNotMet.length, 'must-have is', 'must-haves are')} not met.` : 'Every must-have measured is met.'}
        sub="A must-have is something the law, or a hard rule of search, safety or access, asks for. Open a row to see what was read and what it was measured against."
      >
        {mustNotMet.length ? (
          mustNotMet.map(row)
        ) : (
          <p className="rs-empty">
            <Sq state="met" />
            No must-have was missed.
          </p>
        )}
      </Section>
      {result.areas.map(a => {
        const fs = result.findings.filter(f => f.area === a.id)
        const must = fs.filter(f => f.state === 'not_met' && f.severity === 'must').length
        const rest = fs.filter(f => f.state !== 'met' && !(f.state === 'not_met' && f.severity === 'must')).sort(bySeverity)
        const met = fs.filter(f => f.state === 'met').sort(bySeverity)
        const smaller = rest.length
        const claim =
          !must && !smaller
            ? 'Everything measured is met.'
            : `${must ? `${plural(must, 'must-have')} not met` : 'No must-have missed'}${smaller ? `, ${plural(smaller, 'other finding')} to look at` : ''}.`
        return (
          <Section
            key={a.id}
            id={a.id}
            label={a.name}
            claim={claim}
            strip={fs.map(f => f.state)}
            sub={must && fs.length ? `The ${plural(must, 'must-have')} not met ${must === 1 ? 'is' : 'are'} listed under Fix first.` : undefined}
          >
            {!fs.length ? (
              <p className="rs-empty">No check in this area ran on this site.</p>
            ) : !rest.length ? (
              <p className="rs-empty">
                <Sq state="met" />
                Nothing else to look at here.
              </p>
            ) : (
              rest.map(row)
            )}
            {met.length > 0 && (
              <details className="rs-group">
                <summary className="rs-group-sum">
                  <span className="rs-group-t">
                    <Sq state="met" />
                    Met in {a.name} <b>{met.length}</b>
                  </span>
                  <span className="rs-group-h">checks that passed</span>
                  <span className="rs-chev" aria-hidden="true" />
                </summary>
                <div className="rs-f-body">
                  <div className="rs-group-in">{met.map(row)}</div>
                </div>
              </details>
            )}
          </Section>
        )
      })}
      <Section
        id="more"
        label="Not applicable"
        claim={result.not_applicable.length ? `${plural(result.not_applicable.length, 'check')} did not apply.` : 'Every check applied to this site.'}
        sub="Findings that need a manual review or couldn't be measured are listed in their area. Neither they nor the checks that don't apply count toward the score."
      >
        {result.not_applicable.length > 0 && (
          <details className="rs-group">
            <summary className="rs-group-sum">
              <span className="rs-group-t">
                Not applicable to this site <b>{result.not_applicable.length}</b>
              </span>
              <span className="rs-group-h">left out of the score</span>
              <span className="rs-chev" aria-hidden="true" />
            </summary>
            <div className="rs-f-body">
              <div className="rs-group-in rs-na-list">
                {[...na].map(([reason, titles]) => (
                  <div className="rs-na" key={reason}>
                    <p className="rs-na-reason">{sentence(reason)}</p>
                    <ul>
                      {titles.map(t => (
                        <li key={t}>{t}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </details>
        )}
      </Section>
    </>
  )
}

/**
 * The end panel's band: touching squares in a skyline of column heights stepping down into the panel, from a seeded
 * LCG so every render is the same (DESIGN.md §5). Decoration, not data.
 */
function Band() {
  const cols = 72
  const rows = 4
  let x = 17
  const rnd = () => (x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32
  const rects: ReactNode[] = []
  let h = 3
  for (let c = 0; c < cols; c++) {
    const v = rnd()
    h = Math.max(1, Math.min(rows, h + (v < 0.3 ? -1 : v > 0.7 ? 1 : 0)))
    for (let r = 0; r < h; r++) {
      const k = rnd()
      rects.push(<rect key={`${c}-${r}`} className={`rs-q${k < 0.045 ? 'b' : k < 0.1 ? 'c' : 'a'}`} x={c} y={r} width="1.02" height="1.02" />)
    }
  }
  return (
    <svg className="rs-end-band" viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="xMidYMin slice" aria-hidden="true">
      {rects}
    </svg>
  )
}

function End({ site, token, pending }: { site: Site | null; token: string | null; pending: boolean }) {
  const href = site ? `/waitlist#url=${encodeURIComponent(site.href)}` : '/waitlist'
  return (
    <section className="rs-end" aria-labelledby="rs-end-t">
      <div className="rs-end-panel rs-hold" inert={pending}>
        <Band />
        <p className="eyebrow eyebrow-dark">
          <i />
          Fix prompts
        </p>
        <h2 className="rs-end-title" id="rs-end-t">
          Get the fix prompts for this report.
        </h2>
        <p className="rs-end-lede">
          Each finding comes with a ready-to-run prompt for your coding agent, written for this site. Fix prompts are for registered users; for now, join the
          waitlist and we open registration to you first.
        </p>
        <a className="btn btn-primary" href={href}>
          Join the waitlist to get the fix prompts
        </a>
        {token && (
          <p className="rs-end-alt">
            <a className="rs-end-link" href={`/fork#${token}`}>
              Or tell us whose site it is
            </a>
          </p>
        )}
      </div>
    </section>
  )
}

/** The rail that fills as you read, the prev/next pill on narrow screens, and every row open when printing. */
function Reading() {
  const [current, setCurrent] = useState(0)
  const [shown, setShown] = useState(false)
  const [names, setNames] = useState<string[]>([])
  useEffect(() => {
    const secs = [...document.querySelectorAll<HTMLElement>('[data-sec]')]
    const items = [...document.querySelectorAll<HTMLElement>('[data-rail] li')]
    setNames(secs.map(s => s.dataset.name ?? ''))
    let queued = false
    const update = () => {
      queued = false
      const line = innerHeight * 0.35
      let now = 0
      secs.forEach((s, i) => {
        const r = s.getBoundingClientRect()
        items[i]?.style.setProperty('--p', r.height ? Math.min(1, Math.max(0, (line - r.top) / r.height)).toFixed(3) : '0')
        if (r.top <= line) now = i
      })
      items.forEach((li, i) => {
        const a = li.firstElementChild
        if (i === now) a?.setAttribute('aria-current', 'location')
        else a?.removeAttribute('aria-current')
      })
      setCurrent(now)
      const first = secs[0]?.getBoundingClientRect().top ?? 0
      const last = secs[secs.length - 1]?.getBoundingClientRect()
      setShown(!!last && first < innerHeight * 0.6 && last.bottom > innerHeight * 0.6)
    }
    const queue = () => {
      if (queued) return
      queued = true
      requestAnimationFrame(update)
    }
    let opened: HTMLDetailsElement[] = []
    const before = () => {
      opened = [...document.querySelectorAll<HTMLDetailsElement>('.rs-page details:not([open])')]
      for (const d of opened) d.open = true
    }
    const after = () => {
      for (const d of opened) d.open = false
    }
    addEventListener('scroll', queue, { passive: true })
    addEventListener('resize', queue)
    addEventListener('beforeprint', before)
    addEventListener('afterprint', after)
    update()
    return () => {
      removeEventListener('scroll', queue)
      removeEventListener('resize', queue)
      removeEventListener('beforeprint', before)
      removeEventListener('afterprint', after)
    }
  }, [])
  const jump = (i: number) => {
    const secs = [...document.querySelectorAll<HTMLElement>('[data-sec]')]
    const s = secs[Math.max(0, Math.min(secs.length - 1, i))]
    s?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
  }
  return (
    <div className="rs-pill" hidden={!shown} role="group" aria-label="Move between sections">
      <button className="rs-pill-b" type="button" aria-label="Previous section" onClick={() => jump(current - 1)}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </button>
      <span className="rs-pill-l">
        <span>{names[current] ?? ''}</span> <span className="rs-pill-n">{names.length ? `${current + 1} / ${names.length}` : ''}</span>
      </span>
      <button className="rs-pill-b" type="button" aria-label="Next section" onClick={() => jump(current + 1)}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </button>
    </div>
  )
}
