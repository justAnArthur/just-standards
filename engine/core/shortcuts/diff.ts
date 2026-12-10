// A unified diff read file by file, and the grounding rule: a finding counts only if its quote is in the change.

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
  lines: DiffLine[]
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/**
 * The files of a `git diff`, each with its lines and their new-file line numbers. A file's `---`/`+++` header is read
 * only before its first hunk, and a hunk is read for exactly the lines its `@@` header counts: a removed `-- x` or an
 * added `++ x` is content, never a header.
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
  for (const raw of diff.split('\n')) {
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
      file = { path: raw.match(/ b\/(.+)$/)?.[1] ?? '', added: false, deleted: false, lines: [] }
      files.push(file)
      header = true
      continue
    }
    if (!file) continue
    if (header && raw.startsWith('new file mode')) file.added = true
    else if (header && raw.startsWith('deleted file mode')) file.deleted = true
    else if (header && (raw.startsWith('--- ') || raw.startsWith('+++ '))) {
      const path = raw.slice(4).replace(/^[ab]\//, '')
      // a deleted file has no new path: it stays under the old one
      if (path !== '/dev/null') file.path = path
    } else {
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
  return files
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim()
/** A quote shorter than this matches too much to prove anything (`} catch {`). */
export const MIN_QUOTE = 12

/**
 * Where a quote sits in the new file: its first added line, or where the lines it removes were (in a deleted file, their
 * old line); undefined when the diff doesn't hold it. The quote must lie in one hunk and cover at least one added or removed line: context alone is
 * code the PR didn't write. Whitespace is squashed on both sides.
 */
export function locate(file: DiffFile, quote: string): number | undefined {
  const wanted = squash(quote)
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
const GENERATED_PATH = [
  /(^|\/)migrations\/\d{8}_\d{6}_[^/]+\.json$/, // Payload's schema snapshot beside each migration
  /(^|\/)payload-types\.ts$/,
  /(^|\/)importMap\.[jt]sx?$/,
  /\.snap$/,
  /\.min\.(js|css)$/,
]
/** A generator's mark, as the opening comment of a new file. */
const GENERATED_MARK = /^\s*(\/\/|#|\/\*+|\*|<!--|--)\s*(@generated(?![\w-])|(this file (is|was) )?(auto-?generated|automatically generated)\b)/i

/**
 * A `git diff` with generated files left out of what the judges read: those a path says a generator writes, and new
 * files whose opening comment says one wrote them (an edit to an existing file is always read, whatever it says).
 * Findings are still grounded in the whole diff, so a file that only claims to be generated can't hide one. Returns the diff that
 * remains and the paths left out, for the reviewers and the report to name.
 */
export function withoutGenerated(diff: string) {
  const kept: string[] = []
  const generated: string[] = []
  for (const section of diff.split(/(?=^diff --git )/m).filter(Boolean)) {
    const file = parseDiff(section)[0]
    const path = file?.path ?? ''
    const marked = Boolean(file?.added && file.lines.slice(0, 2).some(l => GENERATED_MARK.test(l.text)))
    if (GENERATED_PATH.some(pattern => pattern.test(path)) || marked) generated.push(path)
    else kept.push(section)
  }
  return { diff: kept.join(''), generated }
}
