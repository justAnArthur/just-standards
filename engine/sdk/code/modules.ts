// The shape of a repo's code: which folders hold how much, which files import which, and where those imports cross
// a module's interface. Vocabulary from mattpocock/skills' codebase-design: a **module** is a folder with an entry
// file (its **interface**); importing past the entry reaches behind its **seam**.
import { posix } from 'node:path'
import type { Checkout } from './checkout.ts'

const CODE = /\.(m|c)?(t|j)sx?$/
const SKIP = /(^|\/)(node_modules|dist|build|out|coverage|vendor|examples|samples|templates|\.next|\.turbo|\.worktrees|\.git)\//
const TEST = /(\.(test|spec|stories)\.[cm]?[tj]sx?$|(^|\/)(__tests__|__mocks__|fixtures?|e2e)\/)/
const GENERATED = /(\.d\.ts$|(^|\/)(payload-types|importMap)\.[tj]s$|(^|\/)migrations\/)/
/**
 * Folders a deployment never runs, for config files too, which `isDeployed` (code only) doesn't judge. Tests, mocks,
 * examples and scripts count at a package's root (`scripts/`, `apps/web/src/tests/`) only: deeper they can be routes
 * (`app/scripts/page.tsx`) or bundled code (`components/scripts/`).
 */
export const NOT_DEPLOYED =
  /(^|\/)(__tests__|__mocks__|__fixtures__|fixtures?|e2e|node_modules)\/|^((apps|packages)\/[^/]+\/)?(src\/)?(tests?|mocks?|examples?|scripts?)\//
/** The files that make a folder a module: the one place others import it from. */
const ENTRY = /^(index|mod|main)\.[cm]?[tj]sx?$/

const IMPORT = /\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/g

export const isCode = (path: string) => CODE.test(path) && !SKIP.test(path)
export const isTest = (path: string) => TEST.test(path)
export const isGenerated = (path: string) => GENERATED.test(path)
/** Source a person maintains: code that isn't a test, a fixture or generated. */
export const isSource = (path: string) => isCode(path) && !isTest(path) && !isGenerated(path)
/** Source a deployment runs: not in a `NOT_DEPLOYED` folder. */
export const isDeployed = (path: string) => isSource(path) && !NOT_DEPLOYED.test(path)

export interface Edge {
  from: string
  to: string
}

/** Every relative import between the checkout's code files, resolved to the file it names. */
export async function importGraph(co: Checkout, files = co.files.filter(isCode)): Promise<Edge[]> {
  const known = new Set(co.files)
  const resolve = (from: string, spec: string) => {
    const base = posix.normalize(posix.join(posix.dirname(from), spec))
    const stem = base.replace(/\.(m|c)?js$/, '')
    const candidates = [base, ...['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs'].flatMap(ext => [stem + ext, `${base}/index${ext}`])]
    return candidates.find(path => known.has(path))
  }
  const edges: Edge[] = []
  for (const from of files) {
    const text = await co.read(from)
    if (!text) continue
    for (const match of text.matchAll(IMPORT)) {
      const spec = (match[1] ?? match[2] ?? match[3]) as string
      if (!spec.startsWith('.')) continue
      const to = resolve(from, spec)
      if (to && to !== from) edges.push({ from, to })
    }
  }
  return edges
}

/** Folders holding more than `max` source files of their own (not counting subfolders): flat bags of files. */
export function flatFolders(files: string[], max: number) {
  const count = new Map<string, string[]>()
  for (const path of files.filter(isSource)) {
    const dir = posix.dirname(path)
    count.set(dir, [...(count.get(dir) ?? []), posix.basename(path)])
  }
  return [...count].filter(([, names]) => names.length > max).map(([dir, names]) => ({ dir, files: names.sort() }))
}

/** Folders with an entry file: modules whose interface is that file. */
export const modulesOf = (files: string[]) => new Set(files.filter(path => isCode(path) && ENTRY.test(posix.basename(path))).map(path => posix.dirname(path)))

const within = (path: string, dir: string) => dir === '.' || path.startsWith(`${dir}/`)

/**
 * Imports that reach past a module's entry into its internals: the importer is outside the module and the target is a
 * file inside it other than its entry (a nested module's entry is still behind the outer module's seam). Tests are allowed past the seam of the module they sit in, not of others.
 */
export function deepImports(edges: Edge[], modules: Set<string>) {
  const found: (Edge & { module: string })[] = []
  for (const edge of edges) {
    if (isGenerated(edge.from)) continue
    // the outermost module that holds the target but not the importer: the first seam the import crosses
    const module = [...modules].filter(dir => within(edge.to, dir) && !within(edge.from, dir)).sort((a, b) => a.length - b.length)[0]
    if (!module) continue
    const entry = ENTRY.test(posix.basename(edge.to)) && posix.dirname(edge.to) === module
    if (!entry) found.push({ ...edge, module })
  }
  return found
}

/**
 * Cycles between sibling folders: folder A imports from its sibling B and B (somewhere inside) imports from A. Each
 * import is lifted to the two children of the folder both files share, so a cycle between `core/fix` and
 * `core/checks` shows however deep the files sit. Tests and fixtures don't count.
 */
export function siblingCycles(edges: Edge[]) {
  const graph = new Map<string, Set<string>>()
  for (const { from, to } of edges.filter(edge => !isTest(edge.from) && !isTest(edge.to))) {
    const a = from.split('/')
    const b = to.split('/')
    let shared = 0
    while (shared < a.length - 1 && shared < b.length - 1 && a[shared] === b[shared]) shared++
    // both must be inside a child folder of the shared folder: a file sitting in the shared folder itself is its parent
    if (shared >= a.length - 1 || shared >= b.length - 1) continue
    const left = a.slice(0, shared + 1).join('/')
    const right = b.slice(0, shared + 1).join('/')
    if (left === right) continue
    graph.set(left, (graph.get(left) ?? new Set()).add(right))
  }
  return stronglyConnected(graph).filter(group => group.length > 1)
}

/** Tarjan's strongly connected components. */
function stronglyConnected(graph: Map<string, Set<string>>) {
  const index = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const onStack = new Set<string>()
  const groups: string[][] = []
  let next = 0
  const visit = (node: string) => {
    index.set(node, next)
    low.set(node, next++)
    stack.push(node)
    onStack.add(node)
    for (const to of graph.get(node) ?? []) {
      if (!index.has(to)) {
        visit(to)
        low.set(node, Math.min(low.get(node)!, low.get(to)!))
      } else if (onStack.has(to)) low.set(node, Math.min(low.get(node)!, index.get(to)!))
    }
    if (low.get(node) === index.get(node)) {
      const group: string[] = []
      let member: string
      do {
        member = stack.pop()!
        onStack.delete(member)
        group.push(member)
      } while (member !== node)
      groups.push(group.sort())
    }
  }
  for (const node of new Set([...graph.keys(), ...[...graph.values()].flatMap(set => [...set])])) if (!index.has(node)) visit(node)
  return groups
}
