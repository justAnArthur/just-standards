// A unified diff read file by file, and the grounding rule: a finding counts only if its quote is in the change.

export interface DiffLine {
  /** `+` added, `-` removed, ` ` context */
  kind: '+' | '-' | ' '
  text: string
  /** its line in the new file; a removed line's in the old one */
  line: number
}

export interface DiffFile {
  path: string
  lines: DiffLine[]
}

/** The files of a `git diff`, each with its lines and their new-file line numbers. */
export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = []
  let file: DiffFile | undefined
  let line = 0
  let old = 0
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git ')) {
      file = undefined
      continue
    }
    if (raw.startsWith('+++ ')) {
      const path = raw.slice(4).replace(/^b\//, '')
      // a deleted file has no new path: it stays under the old one, read from the `---` line before
      if (path !== '/dev/null') files.push((file = { path, lines: [] }))
      continue
    }
    if (raw.startsWith('--- ')) {
      const old = raw.slice(4).replace(/^a\//, '')
      if (old !== '/dev/null') files.push((file = { path: old, lines: [] }))
      continue
    }
    const hunk = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (hunk) {
      old = Number(hunk[1])
      line = Number(hunk[2])
      continue
    }
    if (!file) continue
    const kind = raw[0]
    if (kind === '+') file.lines.push({ kind, text: raw.slice(1), line: line++ })
    else if (kind === ' ') {
      file.lines.push({ kind, text: raw.slice(1), line: line++ })
      old++
    } else if (kind === '-') file.lines.push({ kind, text: raw.slice(1), line: old++ })
  }
  // `--- a/x` then `+++ b/x` pushed the file twice: keep the one that got the lines
  const byPath = new Map<string, DiffFile>()
  for (const f of files) if (!byPath.has(f.path) || f.lines.length) byPath.set(f.path, f)
  return [...byPath.values()]
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim()

/**
 * Where a quote sits in a file's diff: the new-file line of its first line, or undefined when the diff doesn't hold it.
 * Whitespace is squashed on both sides; a quote over several lines must be consecutive in the diff.
 */
export function locate(file: DiffFile, quote: string): number | undefined {
  const wanted = squash(quote)
  if (wanted.length < 8) return undefined
  const texts = file.lines.map(l => squash(l.text))
  // the first line the quote ends on, then the last line it can start on: the tightest window that holds it
  for (let end = 0; end < texts.length; end++) {
    let joined = ''
    for (let start = end; start >= 0 && joined.length < wanted.length + 200; start--) {
      joined = squash(`${texts[start]} ${joined}`)
      if (joined.includes(wanted)) return file.lines[start]!.line
    }
  }
  return undefined
}

/** Whether a quote is in a free text (the PR's description, its commit messages), whitespace squashed. */
export const quotedIn = (text: string, quote: string) => squash(quote).length >= 8 && squash(text).includes(squash(quote))

/** Files a generator writes: their size says nothing about the change, and a reviewer reads their source instead. */
const GENERATED_PATH = [
  /(^|\/)migrations\/[^/]+\.json$/, // Payload's schema snapshot beside each migration
  /(^|\/)payload-types\.ts$/,
  /(^|\/)importMap\.[jt]sx?$/,
  /\.snap$/,
  /\.min\.(js|css)$/,
  /(^|\/)(dist|build|\.next|generated)\//,
]
const GENERATED_MARK = /@generated|DO NOT EDIT|automatically generated|auto-generated/i

/**
 * A `git diff` with generated files left out: those a path says a generator writes, and those whose first added lines
 * say so. Returns the diff that remains and the paths left out, for the reviewer to be told.
 */
export function withoutGenerated(diff: string) {
  const sections = diff.split(/(?=^diff --git )/m).filter(Boolean)
  const kept: string[] = []
  const generated: string[] = []
  for (const section of sections) {
    const path = section.match(/^\+\+\+ b\/(.+)$/m)?.[1] ?? section.match(/^--- a\/(.+)$/m)?.[1] ?? ''
    const head = section
      .split('\n')
      .filter(l => l.startsWith('+') && !l.startsWith('+++'))
      .slice(0, 5)
      .join('\n')
    if (GENERATED_PATH.some(pattern => pattern.test(path)) || GENERATED_MARK.test(head)) generated.push(path)
    else kept.push(section)
  }
  return { diff: kept.join(''), generated }
}
