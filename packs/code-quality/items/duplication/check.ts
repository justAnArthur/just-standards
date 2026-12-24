import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome } from 'just-standards/sdk/checkout'
import { exec, listed, ownTool } from 'just-standards/sdk/exec'
import { isOwnSource } from '../../sources.ts'

/** The share of duplicated lines that still passes. */
export const THRESHOLD = 5
const SHOWN = 3
/** A clone is at least this long, so a shorter file holds none. */
const MIN_LINES = 10
const MIN_TOKENS = 70
/** The share of the source jscpd may leave unread, by the repo's own ignore comments or otherwise, before the rest proves too little. */
export const MAX_UNREAD = 0.1
const ROOTS = ['src', 'app', 'apps', 'packages', 'lib', 'components']

interface Clone {
  lines: number
  firstFile: { name: string; start: number; end: number }
  secondFile: { name: string; start: number; end: number }
}
interface Report {
  duplicates: Clone[]
  statistics: { total: { percentage: number; duplicatedLines: number; lines: number; clones: number; sources: number } }
}

/** `src/a.ts:10-34 ≈ src/b.ts:3-27 (24 lines)` */
export const describe = (clone: Clone) =>
  `${clone.firstFile.name}:${clone.firstFile.start}-${clone.firstFile.end} ≈ ${clone.secondFile.name}:${clone.secondFile.start}-${clone.secondFile.end} (${clone.lines} lines)`

const START = 'jscpd:ignore-start'
const END = 'jscpd:ignore-end'
const linesOf = (text: string) => text.split('\n').length - (text.endsWith('\n') ? 1 : 0)

/** A file without what jscpd leaves out of it for the repo's own comments, and that: an `ignore-start` without its `ignore-end` does nothing. */
function unignored(text: string) {
  let rest = ''
  let at = 0
  const ignored: string[] = []
  for (;;) {
    const from = text.indexOf(START, at)
    const end = from < 0 ? -1 : text.indexOf(END, from)
    if (end < 0) return { rest: rest + text.slice(at), ignored }
    rest += text.slice(at, from)
    at = end + END.length
    ignored.push(text.slice(from, at))
  }
}

/** Where a string, template or pattern that opens at `from` ends; -1 when its line, or for a template the file, ends first. */
function closing(text: string, from: number) {
  const quote = text[from]
  let inClass = false
  for (let at = from + 1; at < text.length; at++) {
    const char = text[at]
    if (char === '\n' && quote !== '`') return -1
    if (char === '\\') at++
    else if (quote === '/' && char === '[') inClass = true
    else if (quote === '/' && char === ']') inClass = false
    else if (char === quote && !inClass) return at + 1
  }
  return -1
}

/**
 * Whether a file holds at least `enough` of what jscpd counts as tokens: a word, a mark, and, however long, a string, a
 * template, a pattern or the text between two JSX tags; a comment is none. Read once from start to end, whatever is in it.
 */
export function holdsTokens(text: string, enough: number) {
  let tokens = 0
  /** the last character before this one that isn't a space: a pattern only starts after some */
  let before = ''
  /** what didn't close, by what opened it, and up to where: not looked for again before that */
  const open: Record<string, number> = {}
  const word = /\w+/y
  const jsxText = /[^<>{}]+/y
  for (let at = 0; at < text.length && tokens < enough;) {
    const char = text[at]!
    let end = -1
    let counts = 1
    if (/\s/.test(char) && text[at - 1] !== '>') {
      at++
      continue
    }
    if (char === '/' && text[at + 1] === '/') {
      end = text.indexOf('\n', at)
      if (end < 0) end = text.length
      counts = 0
    } else if (char === '/' && text[at + 1] === '*') {
      const close = (open['/*'] ?? 0) > at ? -1 : text.indexOf('*/', at + 2)
      if (close < 0) open['/*'] = text.length
      else end = close + 2
      counts = close < 0 ? 1 : 0
    } else if (`"'\``.includes(char) || (char === '/' && before && '=(,:[!&|?{;'.includes(before))) {
      if ((open[char] ?? 0) <= at) {
        end = closing(text, at)
        const line = char === '`' ? -1 : text.indexOf('\n', at)
        if (end < 0) open[char] = line < 0 ? text.length : line
      }
    }
    if (end < 0 && text[at - 1] === '>') {
      jsxText.lastIndex = at
      if (jsxText.test(text) && text[jsxText.lastIndex] === '<') end = jsxText.lastIndex
    }
    if (end < 0 && /\s/.test(char)) {
      at++
      continue
    }
    if (end < 0) {
      word.lastIndex = at
      end = word.test(text) ? word.lastIndex : at + 1
    }
    tokens += counts
    before = text[end - 1]!
    at = end
  }
  return tokens >= enough
}

/** What a file holds for jscpd: its lines, those its ignore comments leave out, and whether the rest is surely long enough to be read. */
export function measured(text: string) {
  const { rest, ignored } = unignored(text)
  const read = linesOf(rest)
  // counted roughly: twice what jscpd asks of a file leaves no doubt
  return {
    lines: linesOf(text),
    ignored: ignored.reduce((sum, part) => sum + linesOf(part), 0),
    read,
    long: read >= MIN_LINES && holdsTokens(rest, 2 * MIN_TOKENS),
  }
}

/** Duplicated code under the threshold, by jscpd over the tracked source in src/, app/, apps/, packages/, lib/, components/. */
export default async function duplication(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  if (!co.local) return { state: 'error', evidence: `jscpd reads a local checkout: give asset ${ctx.asset.id} a path` }
  const sources = co.files.filter(isOwnSource)
  const rooted = sources.filter(path => ROOTS.includes(path.split('/')[0] as string))
  const files = rooted.length ? rooted : sources
  if (files.length === 0) return { state: 'na', evidence: `${co.where} has no JavaScript or TypeScript source` }

  // Only tracked source is read: a copy of it, so build output, node_modules and fixtures never count.
  const dir = await mkdtemp(join(tmpdir(), 'standards-jscpd-'))
  try {
    const copy = join(dir, 'src')
    const held: (ReturnType<typeof measured> & { path: string })[] = []
    for (const path of files) {
      const text = await Bun.file(join(co.where, path)).text()
      await Bun.write(join(copy, path), text)
      held.push({ path, ...measured(text) })
    }
    if (held.every(file => file.lines < MIN_LINES))
      return { state: 'na', evidence: `none of the ${files.length} source files of ${co.where} has the ${MIN_LINES} lines a clone takes` }
    const out = join(dir, 'out')
    const command = await ownTool('jscpd').catch((error: Error) => error.message)
    if (typeof command === 'string')
      return { state: 'error', reason: 'prerequisite', evidence: `jscpd isn't installed beside just-standards (${command}); nothing was measured` }
    const ran = await exec(
      [
        ...command,
        '--silent',
        '--reporters',
        'json',
        '--output',
        out,
        '--min-lines',
        `${MIN_LINES}`,
        '--min-tokens',
        `${MIN_TOKENS}`,
        // by default it skips a file over 1 MB without a word
        '--max-size',
        '1gb',
        '--no-gitignore',
        '--format',
        'typescript,javascript,tsx,jsx',
        copy,
      ],
      { cwd: dir, timeoutMs: 5 * 60_000 },
    )
    const report = Bun.file(join(out, 'jscpd-report.json'))
    if (ran.timedOut) return { state: 'error', evidence: `jscpd didn't finish within 5 minutes on ${co.where}` }
    if (!(await report.exists())) {
      const why = (ran.stderr || ran.stdout).trim().split('\n').at(-1)?.slice(0, 160) || `exited ${ran.code}`
      return { state: 'error', evidence: `the engine's own jscpd couldn't run (${why}); nothing was measured` }
    }
    const { duplicates, statistics } = (await report.json()) as Report
    const total = statistics.total
    const percent = Math.round(total.percentage * 10) / 10
    const clones = duplicates
      .sort((a, b) => b.lines - a.lines)
      .map(clone =>
        describe({
          ...clone,
          firstFile: { ...clone.firstFile, name: clone.firstFile.name.replace(`${copy}/`, '') },
          secondFile: { ...clone.secondFile, name: clone.secondFile.name.replace(`${copy}/`, '') },
        }),
      )
    const across =
      total.sources === files.length
        ? `${files.length} source files`
        : `${total.sources} of ${files.length} source files (jscpd reads none too short to hold a clone)`
    const what = `${total.duplicatedLines} of ${total.lines} lines (${percent}%) in ${total.clones} clones across ${across}`
    const ignoring = held.filter(file => file.ignored)
    const sum = (count: (file: (typeof held)[number]) => number, of = held) => of.reduce((lines, file) => lines + count(file), 0)
    const lines = sum(file => file.lines)
    const ignored = sum(file => file.ignored)
    const silenced = ignored
      ? `; ${ignored} of ${lines} lines are left out by the repo's own jscpd:ignore comments, in ${listed(
          ignoring.map(file => file.path),
          SHOWN,
          ', ',
        )}`
      : ''
    if (total.percentage > THRESHOLD)
      return { state: 'fail', evidence: `${what} are duplicated, over ${THRESHOLD}%; the largest: ${listed(clones, SHOWN)}${silenced}` }
    // what wasn't read may be all copies
    if (ignored > MAX_UNREAD * lines) return { state: 'error', evidence: `too little was read to tell: ${what} are duplicated${silenced}` }
    const long = held.filter(file => file.long)
    if (!total.sources && !long.length)
      return {
        state: 'na',
        evidence: `none of the ${files.length} source files of ${co.where} is long enough to hold a clone (${MIN_LINES} lines and ${MIN_TOKENS} tokens)${silenced}`,
      }
    if (!total.sources || total.sources < long.length * (1 - MAX_UNREAD) || total.lines < sum(file => file.read, long) * (1 - MAX_UNREAD))
      return {
        state: 'error',
        evidence: `jscpd read ${total.sources} files of ${total.lines} lines, where ${long.length} of the ${files.length} source files are long enough to hold a clone: too little to tell${silenced}`,
      }
    return { state: 'pass', evidence: `${what} are duplicated, within ${THRESHOLD}%${clones.length ? `; the largest: ${listed(clones, 1)}` : ''}${silenced}` }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
