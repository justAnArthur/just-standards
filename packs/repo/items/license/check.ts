import { type Context, env, type Outcome, run } from 'just-standards/sdk'

/** An SPDX id GitHub recognised: NOASSERTION is a LICENSE file it couldn't read, OTHER one that is no known license. */
const SPDX = /^[A-Za-z0-9][A-Za-z0-9.+-]*$/
const UNRECOGNISED = /^(NOASSERTION|NONE|OTHER)$/
/** Where a private repo's own license may sit, read through the GitHub API so no checkout is needed. */
export const FILES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'COPYING']
const RESERVES = /all rights reserved|proprietary/i
/** `Copyright (c) 2026 Acme s.r.o.`, `Copyright © 2024-2026 Jane Doe`, `© 2026 Acme` */
const HOLDER = /^[ \t>*#-]*(?:copyright\s*(?:\(c\)|©)?|©)\s*((?:19|20)\d{2}(?:\s*[-–]\s*(?:(?:19|20)\d{2}|present))?),?\s+(\S[^\n]*)$/im
/** A template's blanks: `<year>`, `[fullname]`, `{{ owner }}`, `YOUR NAME`. */
const PLACEHOLDER = /<[^>\n]*>|\[[^\]\n]*\]|\{[^}\n]*\}|\byour (?:name|company)\b|\b(?:company|holder|owner|author) name\b|\bxxx+\b/i

const QUERY = 'query($owner:String!,$name:String!){repository(owner:$owner,name:$name){isPrivate licenseInfo{spdxId} defaultBranchRef{name}}}'
/** gh's answer for a path the branch doesn't have; anything else (auth, rate limit) leaves the file unread, not missing. */
const NOT_FOUND = /\(HTTP 404\)/

const gh = (...args: string[]) => run([env().STANDARDS_GH_BIN, ...args])

/** What reserves rights in a proprietary license's text, or why it doesn't. */
export function proprietary(text: string): { holder: string; year: string } | { problem: string } {
  if (!text.trim()) return { problem: 'is empty' }
  const line = text.match(HOLDER)
  const holder = line?.[2]?.replace(/[.\s]*all rights reserved\.?$/i, '').trim()
  if (!line || !holder || PLACEHOLDER.test(holder)) return { problem: 'names no copyright holder ("Copyright (c) <year> <holder>")' }
  if (!RESERVES.test(text)) return { problem: 'reserves no rights (no "All rights reserved" or "proprietary")' }
  return { holder, year: line[1] as string }
}

export default async function license({ asset }: Context): Promise<Outcome> {
  if (!asset.repo) return { state: 'error', evidence: `asset ${asset.id} has no repo` }
  const [owner, name] = asset.repo.split('/') as [string, string]
  const result = await gh('api', 'graphql', '-F', `owner=${owner}`, '-F', `name=${name}`, '-f', `query=${QUERY}`)
  if (!result.ok) return { state: 'error', evidence: result.stderr || `gh api graphql failed for ${asset.repo}` }
  const { isPrivate, licenseInfo, defaultBranchRef } = JSON.parse(result.stdout).data.repository as {
    isPrivate: boolean
    licenseInfo: { spdxId: string } | null
    defaultBranchRef?: { name: string } | null
  }
  const spdx = licenseInfo?.spdxId
  const where = `github.com/${asset.repo}`
  if (spdx && SPDX.test(spdx) && !UNRECOGNISED.test(spdx)) return { state: 'pass', evidence: `${where}: ${spdx}` }
  const read = spdx ? `GitHub reads its license as ${spdx}` : 'GitHub finds no license'

  if (!isPrivate) return { state: 'fail', evidence: `${where} is public and ${read}: a public repo needs a license GitHub recognises (an SPDX id)` }

  // private: a proprietary LICENSE of its own is enough, on the default branch: GitHub and the contents API read that one
  const branch = defaultBranchRef?.name ? ` of its default branch ${defaultBranchRef.name}` : ''
  for (const file of FILES) {
    const content = await gh('api', `repos/${asset.repo}/contents/${file}`, '-H', 'Accept: application/vnd.github.raw')
    if (!content.ok && NOT_FOUND.test(content.stderr)) continue
    if (!content.ok) return { state: 'error', evidence: `${where}: ${file} could not be read (${content.stderr.trim() || 'gh api failed'})` }
    const verdict = proprietary(content.stdout)
    if ('problem' in verdict) return { state: 'fail', evidence: `${where} is private and ${read}; its ${file} ${verdict.problem}` }
    return { state: 'pass', evidence: `${where} is private; its ${file} reserves all rights for ${verdict.holder} (${verdict.year})` }
  }
  return {
    state: 'fail',
    evidence: `${where} is private and ${read}, and it has no ${FILES.join(', ')} at the root${branch} (a LICENSE on another branch counts once merged)`,
  }
}
