import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome, trackedAbove } from 'just-standards/sdk/checkout'

/** Where GitHub looks for the README, in its order. */
const PLACES = ['', '.github/', 'docs/']
const README = /^readme(\.(md|markdown|mdx|rst|txt|adoc))?$/i
/** The README file names a monorepo's root may hold, for an app folder without its own. */
const README_NAMES = ['README.md', 'readme.md', 'Readme.md', 'README', 'README.markdown', 'README.mdx', 'README.rst', 'README.txt', 'README.adoc']
export const MIN_PROSE = 400
/** Text a template writes, not the repo's own. */
const SCAFFOLD =
  /bootstrapped with|create-next-app|This template provides a minimal setup|Mintlify Starter Kit|lorem ipsum|dolor sit amet|TODO: write|coming soon/i
/** Package managers' ways to run a script. */
const RUNS = /\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([a-z][\w:.-]*)(?![\w:.-]*\/)/g
/** Their own commands, which aren't scripts. */
const BUILT_IN = new Set([
  'install',
  'i',
  'add',
  'remove',
  'ci',
  'init',
  'create',
  'exec',
  'dlx',
  'x',
  'link',
  'publish',
  'update',
  'upgrade',
  'outdated',
  'why',
  'audit',
  'version',
  'pm',
  'test',
])

/** The README's prose: no code, no HTML, no images or badges, link text without its URL, no heading or list markers. */
export function proseOf(text: string) {
  return text
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, ' ')
    .replace(/<!--[\s\S]*?-->|<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)|\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`[^`]*`/g, ' ')
    .replace(/^\s*(#{1,6}|[-*+>]|\d+\.)\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** What makes the text filler: one character over and over, the same line again and again, or few distinct words. */
export function filler(prose: string, text: string) {
  if (/(.)\1{19,}/.test(prose.replace(/[-=_*#~.\s]{20,}/g, ' '))) return 'one character repeated'
  // a command shown in several sections (setup, migrations, deploy) is no padding: only prose lines count
  const lines = text
    .replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '')
    .split('\n')
    .filter(line => !/^\s*(\$\s|`)/.test(line))
    .map(line => line.trim())
    .filter(line => line.length > 20)
  const counts = new Map<string, number>()
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1)
  const repeated = [...counts].find(([, count]) => count >= 3)
  if (repeated) return `the line "${repeated[0].slice(0, 40)}…" ${repeated[1]} times`
  const words = prose.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  if (words.length >= 60 && new Set(words).size / words.length < 0.3) return `${new Set(words).size} distinct words in ${words.length}`
  return undefined
}

/** The README's code: fenced blocks and inline code spans, where commands are shown (prose like "pnpm package manager" is none). */
export const codeOf = (text: string) =>
  [...text.matchAll(/```[^\n]*\n([\s\S]*?)```|~~~[^\n]*\n([\s\S]*?)~~~|`([^`\n]+)`/g)].map(match => match[1] ?? match[2] ?? match[3] ?? '').join('\n')
/** A self-hosted product says how to run it through Docker instead of the package.json scripts. */
const DOCKER_RUN = /\bdocker(?:-compose|\s+compose)\s+(?:-f\s+\S+\s+)*up\b|\bdocker\s+run\b/

export default async function readme(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  // an app folder in a monorepo is described by the repo's own README when it has none of its own
  const path =
    PLACES.map(dir => co.files.find(file => file.startsWith(dir) && README.test(file.slice(dir.length)))).find(Boolean) ??
    (await trackedAbove(co, README_NAMES))[0]
  if (!path) return { state: 'fail', evidence: `no README in ${co.where} or the folders above it` }
  const text = (await co.read(path)) ?? ''
  const prose = proseOf(text)
  const problems: string[] = []
  if (prose.length < MIN_PROSE) problems.push(`${prose.length} characters of prose, under ${MIN_PROSE} (code, badges and markup don't count)`)
  const scaffold = text.match(SCAFFOLD)?.[0]
  if (scaffold) problems.push(`template text ("${scaffold}")`)
  const fill = filler(prose, text)
  if (fill) problems.push(`filler: ${fill}`)
  const headings = text.match(/^#{1,3}\s+\S|^[^\n]+\n(=+|-+)\s*$/gm)?.length ?? 0
  if (headings < 2) problems.push(`${headings} section heading${headings === 1 ? '' : 's'}: say what it is and how to run it under their own headings`)

  // written from the code: the commands it names are the repo's, and a repo with scripts says how to run them; a
  // borrowed root README is held to the root package.json and the app's own
  const manifests = path.startsWith('../') ? [`${path.slice(0, path.lastIndexOf('/') + 1)}package.json`, 'package.json'] : ['package.json']
  const scripts: Record<string, string> = {}
  for (const manifest of manifests)
    try {
      Object.assign(scripts, (JSON.parse((await co.read(manifest)) ?? '{}') as { scripts?: Record<string, string> }).scripts)
    } catch {
      // no package.json, or not JSON: no scripts to hold the README to
    }
  const names = Object.keys(scripts)
  if (names.length) {
    const code = codeOf(text)
    const named = [...code.matchAll(RUNS)].map(match => match[1] as string).filter(name => !BUILT_IN.has(name) && !/\.(m?[jt]sx?|cjs|json)$/.test(name))
    const unknown = [...new Set(named.filter(name => !scripts[name]))]
    if (unknown.length) problems.push(`it runs scripts package.json doesn't have: ${unknown.join(', ')}`)
    // a script counts when the README runs it by name, or writes out the command it stands for (`bun engine/cli/standards.ts`)
    const runsOne =
      named.some(name => scripts[name]) ||
      names.some(name => new RegExp(`\\b(?:run|bun|npm|pnpm|yarn)\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(code)) ||
      Object.values(scripts).some(command => command.length >= 8 && code.includes(command)) ||
      (DOCKER_RUN.test(code) && co.files.some(file => /(^|\/)(Dockerfile|(docker-)?compose(\.[\w-]+)?\.ya?ml)$/.test(file)))
    if (!runsOne) problems.push(`it names none of the scripts (${names.slice(0, 5).join(', ')}), nor runs the repo's Docker setup`)
  }
  if (problems.length) return { state: 'fail', evidence: `${path}: ${problems.join('; ')}` }
  return {
    state: 'pass',
    evidence: `${path}: ${prose.length} characters of prose in ${headings} sections${names.length ? ', naming the repo’s own scripts' : ''}`,
  }
}
