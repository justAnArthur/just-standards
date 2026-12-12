// What a site answers for a page that isn't there: shared by content/not-found (the status) and content/not-found-page (the page).
import { get, resolve, streamed } from 'just-standards/sdk'
import { challenged } from 'just-standards/sdk/firewall'

export interface Answer {
  /** the URL asked for */
  url: string
  status: number
  /** where redirects ended, when somewhere else */
  final?: string
  type: string
  html: string
}

/** Two unknown URLs: one at the top level, one deep in a section, where catch-all routes answer differently. */
export function unknownUrls(site: string) {
  const token = crypto.randomUUID().slice(0, 8)
  return [resolve(`/__standards-404-check-${token}`, site), resolve(`/__standards/404-check/${token}/missing`, site)]
}

/** The answers to the unknown URLs, or the error to report when the site didn't answer or its firewall did instead. */
export async function askUnknown(site: string): Promise<Answer[] | { error: string }> {
  const answers: Answer[] = []
  for (const url of unknownUrls(site)) {
    let response: Response
    try {
      response = await get(url)
    } catch (error) {
      return { error: `${url} did not answer (${(error as Error).message})` }
    }
    const blocked = challenged(response)
    if (blocked) {
      await response.body?.cancel()
      return { error: `${url}: ${blocked}` }
    }
    const final = response.url && response.url !== url ? response.url : undefined
    answers.push({ url, status: response.status, final, type: response.headers.get('content-type') ?? '', html: streamed(await response.text()) })
  }
  return answers
}
