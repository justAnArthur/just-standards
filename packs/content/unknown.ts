// What a site answers for a page that isn't there: shared by content/not-found (the status) and content/not-found-page (the page).
import { get, resolve, streamed } from 'just-standards/sdk'
import { challenged, refusal, unreadReason } from 'just-standards/sdk/firewall'

export interface Answer {
  /** the URL asked for */
  url: string
  status: number
  /** where redirects ended, when somewhere else */
  final?: string
  type: string
  html: string
}

/**
 * Unknown URLs at each depth from one to four segments: a site's routes answer by depth (`/[slug]`, `/[section]/[slug]`,
 * `/[a]/[b]/[c]`), and a catch-all at one depth can answer 200 where the depths either side answer 404.
 */
export function unknownUrls(site: string) {
  const token = crypto.randomUUID().slice(0, 8)
  return [
    `/__standards-404-check-${token}`,
    `/__standards/404-check-${token}`,
    `/__standards/404-check/${token}`,
    `/__standards/404-check/${token}/missing`,
  ].map(path => resolve(path, site))
}

/** Why the unknown URLs' answers can't be read. */
export interface Unread {
  error: string
  reason?: 'refused' | 'unavailable'
}

/**
 * Why the home page says nothing an unknown URL's answer can be told apart from, or undefined when it answers. A host
 * that refuses the checker answers 403 (or 401, 404) to every URL, and only some firewalls mark that refusal with a
 * header `challenged` reads: a client error on the home page too means the site wasn't read, not that it answers 404.
 */
async function homeProblem(site: string): Promise<Unread | undefined> {
  let response: Response
  try {
    // asked now, beside the unknown URLs: an answer from earlier in a scan doesn't say whether the host refuses the checker
    response = await get(site, { cache: 'no-store' })
  } catch (error) {
    return { error: `the home page ${site} did not answer (${(error as Error).message})` }
  }
  await response.body?.cancel()
  const blocked = challenged(response)
  if (blocked) return { reason: 'refused', error: `${site}: ${blocked}` }
  if (response.status >= 400) {
    const why = unreadReason(response)
    const who = why.reason === 'refused' ? 'the host refuses the checker on every URL' : 'the site answers every URL so'
    return { ...why, error: `the home page ${site} answers ${response.status} too: ${who}, so what it answers for a page that isn't there can't be read` }
  }
}

/** The answers to the unknown URLs, or the error to report when the site didn't answer or its firewall did instead. */
export async function askUnknown(site: string): Promise<Answer[] | Unread> {
  const home = await homeProblem(site)
  if (home) return home
  const answers: Answer[] = []
  for (const url of unknownUrls(site)) {
    let response: Response
    try {
      response = await get(url)
    } catch (error) {
      return { error: `${url} did not answer (${(error as Error).message})` }
    }
    // a refusal is the host's answer to the checker, not the status the site gives a page that isn't there
    const blocked = refusal(response)
    if (blocked) {
      await response.body?.cancel()
      const plain = (response.status === 401 || response.status === 403) && !challenged(response)
      return {
        reason: 'refused',
        error: plain ? `${url} answers ${response.status} to an address that doesn't exist; 404 would be right` : `${url}: ${blocked}`,
      }
    }
    const final = response.url && response.url !== url ? response.url : undefined
    answers.push({ url, status: response.status, final, type: response.headers.get('content-type') ?? '', html: streamed(await response.text()) })
  }
  return answers
}
