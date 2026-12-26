// What a run proves and what two runs say together. Pure: the browser's facts are on the `Run`, and nothing is asked here.
import { type Journey, JOURNEY_QUOTE_MAX, type JourneyProof, type JourneyRun, TITLE_MAX } from '../../workspace/index.ts'
import { knownRefusal } from '../expect.ts'
import { addressOf, EMAIL, keyOf, phonesIn, wordsOf } from '../web/index.ts'
import { hasAmount, speaksOf, type Task } from './errand.ts'
import type { RunRecord } from './evidence.ts'
import type { Control, LastPage, Run } from './run.ts'
import { unescaped, words } from './tools.ts'

export type Proof = JourneyProof

type PickEach<T, K extends PropertyKey> = T extends unknown ? Pick<T, Extract<keyof T, K>> : never
export type Verdict = PickEach<Journey, 'state' | 'reason' | 'proof'>

/** Whether an answer says that the asker was turned away, not that the page is broken. */
const turnedAway = (status: number) => knownRefusal(status, undefined, true) || [407, 451, 503].includes(status)

/** An address as v1 carries it: each query parameter keeps its name and loses its value; one without `=` is all value. */
function cleanAddress(address: string) {
  const url = new URL(address)
  url.search = url.search
    .slice(1)
    .split('&')
    .flatMap(part => (part.includes('=') ? part.slice(0, part.indexOf('=')) : []))
    .join('&')
  return addressOf(url.href)
}

const title = (text: string) => wordsOf(text, TITLE_MAX)

/** A street with its house number beside a postcode or a street's word: enough to tell an address from a year or a price. */
const ADDRESSES = [
  /\p{L}[\p{L}.'-]{2,}\s+\d{1,4}\p{L}?(?:\/\d{1,4}\p{L}?)?\s*,\s*(?:\p{Lu}-)?(?:\d{3}\s?\d{2}|\d{4,6})\s+\p{Lu}\p{L}+/u,
  /\d{1,5}\s+(?:\p{Lu}[\p{L}'-]+\s+){1,3}(?:Street|Road|Avenue|Lane|Drive|Boulevard)(?!\p{L})/u,
  /(?<!\p{L})(?:straße|strasse|str\.|ulica|ul\.|námestie|náměstí|ул\.|улица|проспект)\s*[\p{L}. ]{0,30}?,?\s*\d{1,4}(?![\d.,])/iu,
]

const hasContactForm = ({ fields }: LastPage) =>
  fields.some(field => field.type === 'textarea') && fields.some(field => field.type === 'email' || field.type === 'tel')

type Where = Pick<LastPage, 'url' | 'title' | 'heading'>

const speaksHere = (task: Task, { url, title, heading }: Where) => [title, heading, unescaped(new URL(url).pathname)].some(text => speaksOf(task, text))

function fits(task: Task, quote: string, last: LastPage) {
  if (task === 'price') return hasAmount(quote)
  if (task === 'contact')
    return phonesIn(quote).length > 0 || quote.match(EMAIL) !== null || ADDRESSES.some(address => address.test(quote)) || hasContactForm(last)
  return last.fields.some(field => field.type !== 'search') && (speaksHere(task, last) || speaksOf(task, last.text))
}

/** A control is the task's where its name says so, or it is a field of a page that does. */
export const ofTask = (task: Task, control: Control, last: Where) => speaksOf(task, control.name) || (control.field && speaksHere(task, last))

function quoteProof(task: Task, { record, last }: Run): Proof | undefined {
  const { quote } = record.result
  if (!quote || !fits(task, quote.text, last)) return
  const seen = record.steps[quote.atStep - 1]
  if (!seen) return
  return { kind: 'quote', url: cleanAddress(seen.url), text: wordsOf(quote.text, JOURNEY_QUOTE_MAX), run: record.run, step: seen.n }
}

/** A link or button of the task led to an error the program got again: not the start page, nor a search. */
function statusProof(task: Task, { record, errorPage }: Run): Proof | undefined {
  if (!errorPage || errorPage.wall) return
  const step = record.steps[errorPage.step - 1]
  if (!step || (step.kind !== 'open' && step.kind !== 'click') || step.via === 'typed' || step.outcome.kind !== 'error') return
  if (![step.target?.name ?? '', unescaped(new URL(step.url).pathname)].some(text => speaksOf(task, text))) return
  const { status } = step.outcome
  if (status < 400 || turnedAway(status) || errorPage.again !== status) return
  return { kind: 'status', url: cleanAddress(step.url), status, run: record.run, step: step.n }
}

function coveredProof(task: Task, { record, last, cover }: Run): Proof | undefined {
  if (!cover?.stillCovered || cover.unsure || cover.barred.some(button => !button.asksData) || !ofTask(task, cover.control, last)) return
  return {
    kind: 'covered',
    url: cleanAddress(last.url),
    control: title(cover.control.name),
    ...(cover.barred.length ? { asks_data: true as const } : {}),
    run: record.run,
    step: cover.step,
  }
}

function unchangedProof(task: Task, { record, last, press, moved }: Run): Proof | undefined {
  // a page that changes by itself can't be judged by a press, and a field only takes the focus
  if (
    moved ||
    !press ||
    press.control.field ||
    [press.first, press.again].some(effects => Object.values(effects).some(Boolean)) ||
    !ofTask(task, press.control, last)
  )
    return
  return { kind: 'unchanged', url: cleanAddress(last.url), control: title(press.control.name), run: record.run, step: press.step }
}

/** What the program confirmed of a run; undefined where it confirmed nothing. */
export function proofOf(task: Task, run: Run): Proof | undefined {
  const { outcome } = run.record.result
  if (outcome === 'reached') return quoteProof(task, run)
  // a way of the task nobody tried may be the site's way
  if (outcome !== 'not-reachable' || run.robots || run.gated || run.untried.length) return
  const status = statusProof(task, run)
  return status || run.frameRefused ? status : (coveredProof(task, run) ?? unchangedProof(task, run))
}

/** What two proofs must share to be one finding: their kind, their page and what on it. */
function likeness(proof: Proof) {
  const what = proof.kind === 'status' ? proof.status : proof.kind === 'quote' ? '' : words(proof.control).join(' ')
  return `${proof.kind} ${keyOf(proof.url)} ${what} ${proof.kind === 'covered' && !!proof.asks_data}`
}

type Unclear = Extract<Journey, { state: 'unclear' }>['reason']

/** The run gave up on a page with a frame we kept something from: what the page did not do may have waited for that frame. */
const besideRefused = ({ frameRefused, errorPage, record }: Run) => frameRefused && !errorPage && record.result.outcome === 'not-reachable'

/** The most telling reason two runs give no finding. */
function reasonOf(runs: [Run, Run], proofs: (Proof | undefined)[]): Unclear {
  const some = (of: (run: Run) => boolean) => runs.some(of)
  if (some(run => run.robots)) return 'robots'
  if (runs.some((run, i) => run.moved && !proofs[i] && (!!run.press || run.ended === 'moves'))) return 'page_moves'
  if (some(run => run.gated || besideRefused(run) || (!!run.cover?.stillCovered && run.cover.barred.some(button => !button.asksData)))) return 'request_refused'
  if (some(run => run.ended === 'refused' || (!!run.errorPage && (run.errorPage.wall || turnedAway(run.errorPage.again))))) return 'refused'
  if (some(run => run.ended === 'budget')) return 'budget'
  if (some(run => run.ended === 'time')) return 'time'
  // a quote that was not taken is the run's answer, not a fault to report
  const refusedQuote = (run: Run) => !!run.record.result.quoteRefused
  if (some(run => run.ended !== undefined || (run.record.result.outcome === 'our-fault' && !refusedQuote(run)))) return 'error'
  if (some(refusedQuote) && !proofs.some(Boolean)) return 'no_proof'
  const [first, second] = runs.map(run => run.record.result.outcome)
  return first !== second || proofs.some(Boolean) ? 'runs_differ' : 'no_proof'
}

/** A finding only where both runs ended alike and each proved it. The first run's proof is the one shown. */
export function verdictOf(task: Task, runs: [Run, Run]): Verdict {
  const proofs = runs.map(run => proofOf(task, run))
  const [first, second] = proofs
  if (first && second) {
    if (first.kind === 'quote' && second.kind === 'quote') return { state: 'reached', proof: first }
    if (first.kind !== 'quote' && likeness(first) === likeness(second)) return { state: 'stopped', proof: first }
  }
  return { state: 'unclear', reason: reasonOf(runs, proofs) }
}

const OUTCOMES = { reached: 'reached', 'not-reachable': 'not_reachable', 'not-measured': 'not_measured', 'our-fault': 'our_fault' } as const

/** A run's record as v1 has it: no typed words, no answer, no refused requests, addresses and titles cleaned. */
export function shown({ result, ms, steps }: RunRecord): JourneyRun {
  return {
    outcome: OUTCOMES[result.outcome],
    ms,
    ...(result.quoteRefused ? { quote_refused: result.quoteRefused } : {}),
    steps: steps.map(({ n, from, kind, via, url, status, title: name, outcome, shot, target }) => ({
      n,
      from,
      kind,
      ...(via ? { via } : {}),
      url: cleanAddress(url),
      ...(status === undefined ? {} : { status }),
      title: title(name),
      outcome,
      shot,
      ...(target ? { target: { ...target, role: title(target.role), name: title(target.name) } } : {}),
    })),
  }
}
