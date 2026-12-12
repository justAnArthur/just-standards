import { atLeast, type Checkout, closing, codeLines, configFiles, elements, lineAt, type NextApp, source, withoutComments } from 'just-standards/sdk/next'
import { takes } from './bindings.ts'

type Where = 'config' | 'source' | 'app'

interface Rule {
  /** the Next version that deprecated it */
  since: string
  where: Where
  pattern: RegExp
  what: string
  /** only in files importing this name from this module */
  imports?: [module: string, name: string]
}

/** What the Next docs mark deprecated, with what replaces it. middleware → proxy and images.domains have their own items. */
const RULES: Rule[] = [
  { since: '14.0.0', where: 'source', pattern: /\bonLoadingComplete\s*=/, what: 'Image onLoadingComplete → onLoad' },
  {
    since: '15.0.0',
    where: 'config',
    pattern: /(^|[{,\s])['"]?(serverComponentsExternalPackages|bundlePagesExternals)['"]?\s*:/,
    what: 'experimental.serverComponentsExternalPackages → serverExternalPackages, bundlePagesExternals → bundlePagesRouterDependencies',
  },
  { since: '15.0.0', where: 'source', pattern: /\buseFormState\b/, imports: ['react-dom', 'useFormState'], what: "useFormState → React's useActionState" },
  { since: '16.0.0', where: 'source', pattern: /from\s+['"]next\/legacy\/image['"]/, what: 'next/legacy/image → next/image' },
  {
    since: '16.0.0',
    where: 'source',
    pattern: /\brevalidateTag\s*\(\s*(?:[^,()]|\([^()]*\))+\)/,
    imports: ['next/cache', 'revalidateTag'],
    what: "revalidateTag(tag) → revalidateTag(tag, 'max'), or updateTag(tag) in a Server Action",
  },
  { since: '16.0.0', where: 'source', pattern: /\bunstable_(cacheLife|cacheTag)\b/, what: 'unstable_cacheLife / unstable_cacheTag → cacheLife / cacheTag' },
  { since: '16.0.0', where: 'app', pattern: /^\s*export\s+const\s+runtime\s*=\s*['"]edge['"]/, what: "runtime 'edge' is deprecated" },
  { since: '16.0.0', where: 'app', pattern: /^\s*export\s+const\s+preferredRegion\b/, what: 'preferredRegion is deprecated' },
]

const IMAGE_IMPORT = /import\s+(\w+)\s*(?:,\s*\{[^}]*\}\s*)?from\s*['"]next\/image['"]/

/**
 * The names `next/image` is rendered under: its import, and what is set to it (`const Img = NextImage`, a prop
 * defaulted to it: `{ ImageComponent = NextImage }`).
 */
function imageNames(code: string) {
  const name = code.match(IMAGE_IMPORT)?.[1]
  if (!name) return []
  const aliases = [...code.matchAll(new RegExp(`\\b(\\w+)\\s*(?::[^=,;{}\\n]+)?=\\s*${name}\\b(?!\\s*[.(<])`, 'g'))].map(match => match[1] as string)
  return [name, ...new Set(aliases)]
}

/** `<Image priority>`: deprecated in 16 for `preload` (or `loading="eager"`). */
function priorityProps(text: string) {
  const code = withoutComments(text)
  return imageNames(code).flatMap(name =>
    elements(code, name)
      .filter(element => /\spriority(?=[\s=/>])(?!\s*=\s*\{\s*false\s*\})/.test(element.open))
      .map(element => element.line),
  )
}

/** `experimental.turbopack`: moved to the top-level `turbopack` in 16. */
function experimentalTurbopack(text: string) {
  const code = withoutComments(text)
  const hits: number[] = []
  for (const match of code.matchAll(/\bexperimental\s*:\s*\{/g)) {
    const open = match.index + match[0].length - 1
    const block = code.slice(open, closing(code, open) + 1)
    const found = block.match(/[{,\s]turbopack\s*:/)
    if (found?.index !== undefined) hits.push(lineAt(code, open + found.index + 1))
  }
  return hits
}

/** What the app uses that its Next version deprecated: `path:line (what replaces it)`. */
export async function deprecatedHits(app: NextApp, co: Checkout, version: string | undefined) {
  const rules = RULES.filter(rule => atLeast(version, rule.since))
  const v16 = atLeast(version, '16.0.0')
  const hits: string[] = []
  const scan = (path: string, text: string, where: Where[]) => {
    for (const rule of rules.filter(rule => where.includes(rule.where))) {
      if (rule.imports && !takes(text, ...rule.imports)) continue
      for (const line of codeLines(text, rule.pattern)) hits.push(`${path}:${line} (deprecated: ${rule.what})`)
    }
  }
  const config = await configFiles(app, co)
  for (const file of config) {
    scan(file.path, file.text, ['config'])
    if (v16) for (const line of experimentalTurbopack(file.text)) hits.push(`${file.path}:${line} (deprecated: experimental.turbopack → turbopack)`)
  }
  for (const path of source(app.files, /\.(tsx|jsx|ts|js|mjs)$/)) {
    if (config.some(file => file.path === path)) continue
    const text = (await co.read(path)) ?? ''
    scan(path, text, app.appFiles.includes(path) ? ['source', 'app'] : ['source'])
    if (v16) for (const line of priorityProps(text)) hits.push(`${path}:${line} (deprecated: Image priority → preload)`)
  }
  return hits
}
