import { join } from 'node:path'
import { assertValue } from '../expect.ts'
import { type Asset, type Check, expandHome, type Outcome, type RepoExpect } from '../../workspace/index.ts'
import type { Context } from '../context.ts'
import { remoteFile, remoteFiles } from './github.ts'
import { run } from '../../shell/index.ts'

type RepoCheck = Extract<Check, { kind: 'repo' }>

const MAX_GREP_BYTES = 1_000_000
const SHOWN = 5

/** Reads the local checkout when the asset has one, otherwise the default branch on GitHub; a repo it can't read there throws. */
function source(asset: Asset) {
  if (asset.path) {
    const root = expandHome(asset.path)
    return {
      where: root,
      local: true,
      read: async (path: string) => {
        const file = Bun.file(join(root, path))
        return (await file.exists()) ? file.text() : undefined
      },
      tracked: async (path: string) => (await run(['git', 'ls-files', '--error-unmatch', '--', path], root)).ok,
      files: async () => (await run(['git', 'ls-files'], root)).stdout.split('\n').filter(Boolean),
    }
  }
  const repo = asset.repo as string
  return {
    where: `github.com/${repo}`,
    local: false,
    read: (path: string) => remoteFile(repo, path),
    tracked: async (path: string) => (await remoteFile(repo, path)) !== undefined,
    files: () => remoteFiles(repo),
  }
}

type Source = ReturnType<typeof source>

async function grepFiles(expect: Extract<RepoExpect, { grep: string }>, src: Source) {
  // a grep can't be told on GitHub: not a failure of the repo, a check that couldn't run
  if (!src.local) throw new Error(`grep needs a local checkout; ${src.where} has none`)
  const glob = new Bun.Glob(expect.in)
  const pattern = new RegExp(expect.grep, 'm')
  const hits: string[] = []
  for (const path of (await src.files()).filter(path => glob.match(path))) {
    const file = Bun.file(join(src.where, path))
    if (file.size > MAX_GREP_BYTES) continue
    const text = await file.text()
    const match = pattern.exec(text)
    if (!match) continue
    const line = text.slice(0, match.index).split('\n').length
    hits.push(`${path}:${line}`)
  }
  if (expect.none)
    return hits.length ? `/${expect.grep}/ in ${hits.slice(0, SHOWN).join(', ')}${hits.length > SHOWN ? ` and ${hits.length - SHOWN} more` : ''}` : undefined
  return hits.length ? undefined : `no file matching ${expect.in} contains /${expect.grep}/`
}

async function expectOne(expect: RepoExpect, src: Source) {
  if ('untracked' in expect) return (await src.tracked(expect.untracked)) ? `${expect.untracked} is tracked in ${src.where}` : undefined
  if ('glob' in expect) {
    const glob = new Bun.Glob(expect.glob)
    const except = expect.except.map(pattern => new Bun.Glob(pattern))
    const found = (await src.files()).filter(path => glob.match(path) && !except.some(e => e.match(path)))
    if (expect.max !== undefined && found.length > expect.max) {
      return `tracked in ${src.where}: ${found.slice(0, SHOWN).join(', ')}${found.length > SHOWN ? ` and ${found.length - SHOWN} more` : ''}`
    }
    const min = expect.max === 0 ? 0 : expect.min
    return found.length >= min ? undefined : `no tracked file matches ${expect.glob}${expect.min > 1 ? ` (${found.length} of ${expect.min})` : ''}`
  }
  if ('grep' in expect) return grepFiles(expect, src)
  return assertValue(expect.file, await src.read(expect.file), expect)
}

export async function repo(check: RepoCheck, { asset }: Context): Promise<Outcome> {
  if (!(asset.path || asset.repo)) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has neither a path nor a repo` }
  const src = source(asset)
  if (asset.path && !(await run(['git', '-C', src.where, 'rev-parse', '--git-dir'])).ok) {
    return { state: 'error', reason: 'prerequisite', evidence: `${src.where} is not a git checkout` }
  }
  const failures: string[] = []
  // expectations that couldn't be told (a repo that can't be read, a grep without a checkout): never a missing file
  const unchecked: string[] = []
  for (const expect of check.expect) {
    try {
      const failure = await expectOne(expect, src)
      if (failure) failures.push(failure)
    } catch (error) {
      unchecked.push(error instanceof Error ? error.message : String(error))
    }
  }
  // a real failure fails the check, whatever else couldn't be told; with none, an unchecked expectation is an error
  if (failures.length > 0) {
    const also = unchecked.length ? [`couldn't check: ${unchecked.join('; ')}`] : []
    return { state: 'fail', evidence: [...failures, ...also].join('; ') }
  }
  if (unchecked.length > 0) return { state: 'error', evidence: unchecked.join('; ') }
  return { state: 'pass', evidence: src.where }
}
