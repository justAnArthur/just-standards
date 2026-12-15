// A unified diff read file by file, and the grounding rule: a finding counts only if its quote is in the change.
import { RunError } from '../shell/index.ts'

export interface DiffLine {
  /** `+` added, `-` removed, ` ` context */
  kind: '+' | '-' | ' '
  text: string
  /** its line in the new file; a removed line's in the old one */
  line: number
  /** where it is in the new file: a removed line's is the line that took its place */
  at: number
  /** which hunk of its file it is in: a quote never spans two */
  hunk: number
}

export interface DiffFile {
  path: string
  /** the diff's header says the file is new */
  added: boolean
  /** the diff's header says the file is deleted: its lines exist only in the old one */
  deleted: boolean
  /** git shows no lines of it: `Binary files … differ` */
  binary: boolean
  /** a submodule's commit: what it holds is in another repo */
  submodule: boolean
  lines: DiffLine[]
  /** its part of the diff, as git wrote it */
  section: string
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 }
/** A path as git quotes it in a header when it holds a quote, a backslash or a control character (`"a/x\ty"`), read back. */
function unquoted(path: string) {
  if (!/^".*"$/s.test(path)) return path
  const bytes: number[] = []
  for (const [, octal, escape, plain] of path.slice(1, -1).matchAll(/\\([0-7]{3})|\\(.)|([^\\]+)/gs)) {
    if (octal) bytes.push(Number.parseInt(octal, 8))
    else if (escape) bytes.push(ESCAPES[escape] ?? escape.charCodeAt(0))
    else bytes.push(...new TextEncoder().encode(plain))
  }
  return new TextDecoder().decode(Uint8Array.from(bytes))
}

/** The path a `diff --git a/x b/x` line names: the only one there is for a binary file or a change of mode. */
function gitPath(names: string) {
  const quoted = names.match(/ ("b\/(?:[^"\\]|\\.)*")$/)?.[1]
  if (quoted) return unquoted(quoted).slice(2)
  // the same path twice, so it splits in the middle: a path may itself hold ` b/`
  const half = names.slice((names.length + 1) / 2)
  return names === `a/${half.slice(2)} ${half}` ? half.slice(2) : (names.match(/ b\/(.+)$/)?.[1] ?? '')
}

/** Whether a finder means this file: it may name it as the diff's header does, with `a/` or `b/`, or in git's quotes. */
export const namedBy = (file: DiffFile, name: string) =>
  [name.trim(), unquoted(name.trim())].flatMap(path => [path, path.replace(/^[ab]\//, '')]).some(path => path.normalize('NFC') === file.path.normalize('NFC'))

/**
 * The files of a `git diff`, each with its lines and their new-file line numbers. A file's `---`/`+++` header is read
 * only before its first hunk, and a hunk is read for exactly the lines its `@@` header counts: a removed `-- x` or an
 * added `++ x` is content, never a header. Lines end at `\n` alone, as git's do: a `\r` or U+2028 in a line is part of it.
 * Throws on a diff it can't read (no file in it, a hunk cut short): read as empty, it would pass unreviewed.
 */
export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = []
  let file: DiffFile | undefined
  let header = false
  let hunk = 0
  let oldLeft = 0
  let newLeft = 0
  let old = 0
  let line = 0
  const rows = diff.split('\n')
  if (rows.at(-1) === '') rows.pop()
  for (const raw of rows) {
    if (file && !raw.startsWith('diff --git ')) file.section += `${raw}\n`
    if (file && (oldLeft > 0 || newLeft > 0)) {
      const kind = raw[0]
      if (kind === '\\') continue // `\ No newline at end of file`
      if (kind === '+') {
        file.lines.push({ kind, text: raw.slice(1), line, at: line++, hunk })
        newLeft--
      } else if (kind === '-') {
        file.lines.push({ kind, text: raw.slice(1), line: old++, at: line, hunk })
        oldLeft--
      } else {
        file.lines.push({ kind: ' ', text: raw.slice(1), line, at: line++, hunk })
        old++
        oldLeft--
        newLeft--
      }
      continue
    }
    if (raw.startsWith('diff --git ')) {
      file = { path: gitPath(raw.slice('diff --git '.length)), added: false, deleted: false, binary: false, submodule: false, lines: [], section: `${raw}\n` }
      files.push(file)
      header = true
      continue
    }
    if (!file) continue
    if (header && /^(index|new file mode|deleted file mode|new mode) .*\b160000$/.test(raw)) file.submodule = true
    if (header && raw.startsWith('new file mode')) file.added = true
    else if (header && raw.startsWith('deleted file mode')) file.deleted = true
    else if (header && (raw.startsWith('--- ') || raw.startsWith('+++ '))) {
      // git ends a path that holds a space with a tab
      const path = unquoted(raw.slice(4).replace(/\t$/, '')).replace(/^[ab]\//, '')
      // a deleted file has no new path: it stays under the old one
      if (path !== '/dev/null') file.path = path
    } else if (header && /^(rename|copy) to /.test(raw)) file.path = unquoted(raw.replace(/^\w+ to /, ''))
    else if (header && raw.startsWith('Binary files ')) file.binary = true
    else {
      const at = raw.match(HUNK)
      if (!at) continue
      header = false
      hunk++
      old = Number(at[1])
      oldLeft = at[2] === undefined ? 1 : Number(at[2])
      line = Number(at[3])
      newLeft = at[4] === undefined ? 1 : Number(at[4])
    }
  }
  if (oldLeft > 0 || newLeft > 0) throw new RunError(`the diff of ${file?.path} is cut short`)
  if (diff.trim() && !files.length) throw new RunError(`git diff printed something that is no diff: ${diff.trim().slice(0, 80)}`)
  return files
}

/** Text compared as a reader sees it: one space for any whitespace, accents composed. */
export const squash = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim()
/** A quote shorter than this matches too much to prove anything (`} catch {`). */
export const MIN_QUOTE = 12

/**
 * Where a quote sits in the new file: its first added line, or where the lines it removes were (in a deleted file, their
 * old line); undefined when the diff doesn't hold it. The quote must lie in one hunk and cover at least one added or removed line: context alone is
 * code the PR didn't write. Whitespace is squashed on both sides, and a quote copied with the diff's `+`, `-` or space
 * before each line is read without them.
 */
export function locate(file: DiffFile, quote: string): number | undefined {
  return find(file, squash(quote)) ?? find(file, squash(withoutMarkers(quote)))
}

const withoutMarkers = (quote: string) =>
  quote
    .split('\n')
    .map(line => line.replace(/^\s*[+-]/, ''))
    .join('\n')

function find(file: DiffFile, wanted: string): number | undefined {
  if (wanted.length < MIN_QUOTE) return undefined
  const texts = file.lines.map(l => squash(l.text))
  // the first line the quote ends on, then the last line it can start on: the tightest window that holds it
  for (let end = 0; end < texts.length; end++) {
    let joined = ''
    for (let start = end; start >= 0 && file.lines[start]!.hunk === file.lines[end]!.hunk && joined.length < wanted.length + 200; start--) {
      joined = squash(`${texts[start]} ${joined}`)
      if (!joined.includes(wanted)) continue
      // a window that holds the quote without its last line is a wider one around an earlier match: not this quote
      const needsEnd = !squash(texts.slice(start, end).join(' ')).includes(wanted)
      const window = file.lines.slice(start, end + 1)
      const changed = window.find(l => l.kind === '+') ?? window.find(l => l.kind === '-')
      if (needsEnd && changed) return file.deleted ? changed.line : changed.at
      break
    }
  }
  return undefined
}

/** Whether a quote is in a free text (the PR's description, its commit messages), whitespace squashed. */
export const quotedIn = (text: string, quote: string) => squash(quote).length >= MIN_QUOTE && squash(text).includes(squash(quote))

/** Files a generator writes: their size says nothing about the change, and a reviewer reads their source instead. */
const GENERATED_PATH = [/(^|\/)payload-types\.ts$/, /(^|\/)importMap\.[jt]sx?$/, /\.snap$/, /\.min\.(js|css)$/]
/** Payload's schema snapshot beside each migration: data, always under a new name, so its folder tells whether a generator writes there. */
const SNAPSHOT = /(^|\/)migrations\/\d{8}_\d{6}_[^/]+\.json$/
/** A generator's mark, in a file's opening comment. */
const GENERATED_MARK = /^\s*(\/\/|#|\/\*+|\*|<!--|--)\s*(@generated(?![\w-])|(this file (is|was) )?(auto-?generated|automatically generated)\b)/i

const folder = (path: string) => path.slice(0, path.lastIndexOf('/') + 1)

/** The base branch, the one side of a pull request its author didn't write. */
export interface BaseFiles {
  paths: string[]
  read: (path: string) => Promise<string>
}

/**
 * The files of a diff apart by whether judges read them. One is left out as generated only on the base branch's word: it
 * is there already, under a generator's path or with a generator's mark in its opening comment; or it is a migration's
 * snapshot in a folder that holds others there. A new file is read whatever its name or its first line says, since the
 * pull request wrote both.
 */
export async function withoutGenerated(files: DiffFile[], base: BaseFiles) {
  const there = new Set(base.paths)
  const snapshots = new Set(base.paths.filter(path => SNAPSHOT.test(path)).map(folder))
  const generatedInBase = async (path: string) => {
    if (SNAPSHOT.test(path)) return snapshots.has(folder(path))
    if (!there.has(path)) return false
    if (GENERATED_PATH.some(pattern => pattern.test(path))) return true
    return (await base.read(path))
      .split('\n')
      .slice(0, 2)
      .some(line => GENERATED_MARK.test(line))
  }
  const kept: DiffFile[] = []
  const generated: string[] = []
  for (const file of files) {
    if (!file.binary && (await generatedInBase(file.path))) generated.push(file.path)
    else kept.push(file)
  }
  return { kept, generated }
}
