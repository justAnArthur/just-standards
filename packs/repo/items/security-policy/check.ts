import { type Context, env, type Outcome, run } from 'just-standards/sdk'

/** Where GitHub reads a security policy, in its order: `.github/`, the root, `docs/`. */
export const PATHS = ['.github/SECURITY.md', 'SECURITY.md', 'docs/SECURITY.md']
const QUERY = 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){isPrivate isSecurityPolicyEnabled}}'
const NOT_FOUND = /\(HTTP 404\)/
/** A way to report: an address, a link, or GitHub's private vulnerability reporting. */
const CHANNEL =
  /[\w.+-]+@[\w-]+(\.[\w-]+)+|https?:\/\/\S+|\bsecurity\/advisories\b|private vulnerability report|report a vulnerability|security advisor(y|ies)/i
const MIN_TEXT = 60

const gh = (...args: string[]) => run([env().STANDARDS_GH_BIN, ...args])

/** The policy's text without markup, for its length. */
const prose = (text: string) =>
  text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/[#>*_`|-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Why a policy doesn't tell a reporter what to do, or undefined when it does. */
export function weakPolicy(text: string): string | undefined {
  const body = prose(text)
  if (body.length < MIN_TEXT) return `is ${body.length ? 'a stub' : 'empty'} (${body.length} characters of text)`
  if (/\b(todo|tbd|lorem ipsum)\b|\[(your|email|contact)[^\]]*\]|<(your|email)[^>]*>/i.test(body)) return 'is a template with its blanks unfilled'
  if (!CHANNEL.test(text)) return 'names no way to report a vulnerability (an address, a link, or GitHub private vulnerability reporting)'
}

/** The first policy file of `repo` GitHub would show, or a string saying why it couldn't be read. */
async function policyOf(repo: string): Promise<{ path: string; text: string } | string | undefined> {
  for (const path of PATHS) {
    const content = await gh('api', `repos/${repo}/contents/${path}`, '-H', 'Accept: application/vnd.github.raw')
    if (!content.ok && NOT_FOUND.test(content.stderr)) continue
    if (!content.ok) return `${path} could not be read (${content.stderr.trim() || 'gh api failed'})`
    return { path, text: content.stdout }
  }
}

/**
 * A public repo has a security policy, its own or its owner's default (a `.github` repo), that says how to report a
 * vulnerability privately. A private repo has no outside reporters: n/a.
 */
export default async function securityPolicy({ asset }: Context): Promise<Outcome> {
  if (!asset.repo) return { state: 'error', evidence: `asset ${asset.id} has no repo` }
  const [owner, name] = asset.repo.split('/') as [string, string]
  const where = `github.com/${asset.repo}`
  const result = await gh('api', 'graphql', '-F', `owner=${owner}`, '-F', `name=${name}`, '-f', `query=${QUERY}`)
  if (!result.ok) return { state: 'error', evidence: result.stderr || `gh api graphql failed for ${asset.repo}` }
  const { isPrivate } = JSON.parse(result.stdout).data.repository as { isPrivate: boolean; isSecurityPolicyEnabled?: boolean }
  if (isPrivate) return { state: 'na', evidence: `${where} is private: it has no outside reporters to tell` }

  const own = await policyOf(asset.repo)
  const found = own ?? (name === '.github' ? undefined : await policyOf(`${owner}/.github`))
  if (typeof found === 'string') return { state: 'error', evidence: `${where}: ${found}` }
  if (!found)
    return {
      state: 'fail',
      evidence: `${where} is public and has no SECURITY.md (in .github/, the root or docs/), nor does ${owner}/.github: a reporter has no private way to tell you`,
    }
  const from = own ? found.path : `${owner}/.github's ${found.path} (the owner's default)`
  const weak = weakPolicy(found.text)
  if (weak) return { state: 'fail', evidence: `${where}: ${from} ${weak}` }
  return { state: 'pass', evidence: `${where}: ${from} says how to report a vulnerability` }
}
