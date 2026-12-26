import { type Context, type Outcome, pathOf } from 'just-standards/sdk'
import { type PageProblem, pagesFound } from 'just-standards/sdk/links'
import { htmlPages, some } from 'just-standards/sdk/seo'
import { visibleText } from 'just-standards/sdk/text'

/** Text past this many characters, about 25,000 tokens, is cut by agents that read a page: the limit ai-visibility/llms-txt holds llms.txt to. */
export const MAX_TEXT = 100_000
/** Googlebot reads the first 2 MB of a page's HTML, uncompressed. */
export const MAX_HTML = 2 * 1024 * 1024

const thousands = (count: number) => `${Math.round(count / 1000)},000`

/** What an agent would lose of a page, or undefined when it reads all of it. */
export function sizeProblem(bytes: number, characters: number) {
  if (bytes > MAX_HTML) return `its code is ${(bytes / 1024 / 1024).toFixed(1)} MB, and Google reads only the first 2 MB`
  if (characters > MAX_TEXT) return `its text is ${thousands(characters)} characters long, and AI assistants often stop reading after about 100,000`
}

/** Every crawled page is short enough to be read whole: its HTML by Googlebot, its text by an agent. */
export default async function pageSize(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const failures: PageProblem[] = []
  let longest = { characters: 0, path: '/' }
  for (const page of pages) {
    const characters = (await visibleText(page.html)).length
    if (characters > longest.characters) longest = { characters, path: pathOf(page.url) }
    const problem = sizeProblem(Buffer.byteLength(page.sent), characters)
    if (problem) failures.push({ page, said: `${pathOf(page.url)}: ${problem}` })
  }
  if (failures.length) return { state: 'fail', evidence: `${some(failures.map(({ said }) => said))} (${pages.length} pages read)`, ...pagesFound(failures) }
  return {
    state: 'pass',
    evidence: `every page is short enough to be read to the end; the longest, ${longest.path}, has ${longest.characters} characters of text (${pages.length} pages read)`,
  }
}
