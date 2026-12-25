import { select, siteOf } from 'just-standards/sdk'

interface Cell {
  /** Its place among all the page's cells, in the order they open. */
  index: number
  column: number
  text: string
  hrefs: string[]
}

/** A name as a domain writes it: "Little Warden" is `littlewarden`. */
const plain = (name: string) =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

/** The name a site's domain carries: `littlewarden` of https://app.little-warden.com/pricing. */
function domainName(url: string) {
  const site = siteOf(new URL(url).hostname)
  return plain(site.slice(0, site.indexOf('.')))
}

/** Every table of the page as its rows of cells. A table inside another is one of its own. */
async function tablesOf(html: string, base: string) {
  const tables: Cell[][][] = []
  const open: { rows: Cell[][]; cell?: Cell }[] = []
  let index = 0
  await new HTMLRewriter()
    .on('table', {
      element(element) {
        const table: (typeof open)[number] = { rows: [] }
        tables.push(table.rows)
        open.push(table)
        element.onEndTag(() => void open.pop())
      },
    })
    .on('tr', { element: () => void open.at(-1)?.rows.push([]) })
    .on('td, th', {
      element() {
        const table = open.at(-1)
        const row = table?.rows.at(-1)
        const place = index++
        if (!table || !row) return
        const before = row.at(-1)
        const cell: Cell = { index: place, column: before ? before.column + 1 : 0, text: '', hrefs: [] }
        row.push(cell)
        table.cell = cell
      },
      text(chunk) {
        const cell = open.at(-1)?.cell
        if (cell) cell.text += chunk.text
      },
    })
    .on('a[href]', {
      element(element) {
        const href = URL.parse(element.getAttribute('href') ?? '', base)
        if (href && /^https?:$/.test(href.protocol)) open.at(-1)?.cell?.hrefs.push(href.href)
      },
    })
    .transform(new Response(html))
    .text()
  return tables
}

/**
 * The cells of a comparison table that are about another company's offer. A line of the table (a row by its first cell,
 * a column by its top one) is another company's when it is headed by that company's name and links its site, and nothing of
 * ours; or when another line is headed by this site's own name, so that the table sets it against the rest.
 */
function othersCells(rows: Cell[][], own: Set<string>, home: string) {
  const ours = (href: string) => siteOf(new URL(href).hostname) === siteOf(new URL(home).hostname)
  const about = (lines: Cell[][]) => {
    const headed = lines.map(line => ({ line, name: plain(line[0]?.text ?? '') }))
    const against = headed.some(({ name }) => own.has(name))
    return headed
      .filter(({ line, name }) => {
        if (!name || [...own].some(mine => name.includes(mine))) return false
        const hrefs = line.flatMap(cell => cell.hrefs)
        return against || (!hrefs.some(ours) && hrefs.some(href => domainName(href) === name))
      })
      .flatMap(({ line }) => line)
  }
  const [top = [], ...below] = rows
  // the first row and the first column hold the headings of the other axis
  const columns = top.slice(1).map(head => [head, ...below.flatMap(row => row.filter(cell => cell.column === head.column))])
  return [...about(below), ...about(columns)]
}

/** The page without what its comparison tables say of other companies' offers: their prices and price lists aren't this site's. */
export async function withoutOthersOffers(html: string, home: string) {
  if (!/<table/i.test(html)) return html
  const siteName = (await select(html, 'meta[property="og:site_name" i]'))[0]?.attrs.content ?? ''
  const own = new Set([domainName(home), plain(siteName)].filter(name => name.length > 1))
  const others = new Set((await tablesOf(html, home)).flatMap(rows => othersCells(rows, own, home)).map(cell => cell.index))
  if (!others.size) return html
  let index = 0
  return new HTMLRewriter()
    .on('td, th', {
      element(element) {
        if (others.has(index++)) element.setInnerContent('')
      },
    })
    .transform(new Response(html))
    .text()
}
