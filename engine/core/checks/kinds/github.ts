import { assertValue } from '../expect.ts'
import type { Check, GithubField, Outcome } from '../../workspace/index.ts'
import type { Context } from '../context.ts'
import { ghBin, run } from '../../shell/index.ts'

type GithubCheck = Extract<Check, { kind: 'github' }>

const QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){
  description homepageUrl isArchived isPrivate licenseInfo{spdxId}
  repositoryTopics(first:30){nodes{topic{name}}}
}}`

interface Meta {
  description: string | null
  homepageUrl: string | null
  isArchived: boolean
  isPrivate: boolean
  licenseInfo: { spdxId: string } | null
  repositoryTopics: { nodes: { topic: { name: string } }[] }
}

const metas = new Map<string, Promise<Meta>>()

function meta(repo: string) {
  const cached = metas.get(repo)
  if (cached) return cached
  const [owner, name] = repo.split('/') as [string, string]
  const loaded = run([ghBin(), 'api', 'graphql', '-F', `owner=${owner}`, '-F', `name=${name}`, '-f', `query=${QUERY}`]).then(result => {
    if (!result.ok) throw new Error(result.stderr || `gh api graphql failed for ${repo}`)
    return JSON.parse(result.stdout).data.repository as Meta
  })
  metas.set(repo, loaded)
  return loaded
}

/** Why a repo can't be read on GitHub: what gh said (no token, refused, rate limited, not found). */
const unreadable = (repo: string, said: string) => new Error(`couldn't read github.com/${repo} on GitHub: ${said || 'gh failed'}`)
const notFound = (said: string) => /\(HTTP 404\)/.test(said)

const reachable = new Map<string, Promise<void>>()

/**
 * Resolves when the repo itself can be read on GitHub, throws when it can't. GitHub answers 404 for every file of a
 * private repo the token doesn't reach, as it does for a file that isn't there: a 404 is a missing file only once the
 * repo answers.
 */
function readableRepo(repo: string) {
  const cached = reachable.get(repo)
  if (cached) return cached
  const probed = run([ghBin(), 'api', `repos/${repo}`, '--jq', '.full_name']).then(result => {
    if (!result.ok) throw unreadable(repo, result.stderr)
  })
  reachable.set(repo, probed)
  return probed
}

/** The raw text GitHub serves at `endpoint` of the repo; undefined when it isn't there, and throws when the repo can't be read. */
async function remoteRaw(repo: string, endpoint: string) {
  const result = await run([ghBin(), 'api', `repos/${repo}/${endpoint}`, '-H', 'Accept: application/vnd.github.raw'])
  if (result.ok) return result.stdout
  if (!notFound(result.stderr)) throw unreadable(repo, result.stderr)
  await readableRepo(repo)
  return undefined
}

/** A file's text from the default branch on GitHub, or undefined when it isn't there. Throws when the repo can't be read. */
export const remoteFile = (repo: string, path: string) => remoteRaw(repo, `contents/${path}`)

/** The files tracked on the default branch on GitHub. Throws when the repo can't be read: never an empty tree. */
export async function remoteFiles(repo: string): Promise<string[]> {
  const tree = await run([ghBin(), 'api', `repos/${repo}/git/trees/HEAD?recursive=1`, '--jq', '.tree[] | select(.type == "blob") | .path'])
  if (!tree.ok) throw unreadable(repo, tree.stderr)
  return tree.stdout.split('\n').filter(Boolean)
}

async function field(repo: string, name: GithubField): Promise<string | string[] | undefined> {
  if (name === 'readme') return (await remoteRaw(repo, 'readme')) || undefined
  const m = await meta(repo)
  const values: Record<Exclude<GithubField, 'readme'>, string | string[] | undefined> = {
    description: m.description ?? undefined,
    topics: m.repositoryTopics.nodes.map(node => node.topic.name),
    homepage: m.homepageUrl ?? undefined,
    license: m.licenseInfo?.spdxId,
    archived: String(m.isArchived),
    private: String(m.isPrivate),
  }
  return values[name]
}

export async function github(check: GithubCheck, { asset }: Context): Promise<Outcome> {
  if (!asset.repo) return { state: 'error', reason: 'prerequisite', evidence: `asset ${asset.id} has no repo` }
  const failures: string[] = []
  try {
    if (check.public_only && (await meta(asset.repo)).isPrivate) {
      return { state: 'pass', evidence: `github.com/${asset.repo} is private: this standard holds only public repos` }
    }
    for (const expect of check.expect) {
      const failure = await assertValue(expect.field, await field(asset.repo, expect.field), expect)
      if (failure) failures.push(failure)
    }
  } catch (error) {
    return { state: 'error', reason: 'error', evidence: (error as Error).message }
  }
  if (failures.length > 0) return { state: 'fail', evidence: failures.join('; ') }
  return { state: 'pass', evidence: `github.com/${asset.repo}` }
}
