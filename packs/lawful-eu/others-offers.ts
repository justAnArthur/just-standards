import { decode, select, siteOf } from 'just-standards/sdk'

interface Cell {
  /** Its place among all the page's cells, in the order they open. */
  index: number
  text: string
  hrefs: string[]
  /** It has a button or a form: something here can be bought or asked for. */
  acts: boolean
  colspan: number
  rowspan: number
}
/** A table as a grid: a cell that spans rows or columns stands in each of them. */
type Grid = (Cell | undefined)[][]

/** A name as a domain writes it: "Little Warden (UK)" is `littlewarden`. */
const plain = (name: string) =>
  decode(name)
    .replace(/\([^)]*\)/g, '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

/** The name a site's domain carries: `littlewarden` of https://app.little-warden.com/pricing. */
function domainName(url: string) {
  const site = siteOf(new URL(url).hostname)
  return plain(site.slice(0, site.indexOf('.')))
}

/** Shorter than this, a name found inside a longer domain says little (`go` in google). */
const MIN_INSIDE = 5
/** A company's name and its domain's: the same, or the name inside it (Fathom, usefathom.com). */
const sameName = (name: string, domain: string) => name === domain || (name.length >= MIN_INSIDE && domain.includes(name))

/** The words a page heads a comparison with. */
const COMPARISON =
  /(?<!\p{L})(?:vs\.?|versus|alternatives?|compar\p{L}*|vergleich\p{L}*|porovnan\p{L}*|srovnán\p{L}*|other tools|competitors?|konkuren\p{L}*)(?!\p{L})/iu

/**
 * Runs through the page's tables. An end tag of a row or a cell may be left out in HTML, and the rewriter then never
 * closes it: the cell a text belongs to is the last one opened, until the next cell, row or the table's end.
 */
async function throughCells(
  html: string,
  on: {
    table?: () => void
    cell: (element: HTMLRewriterTypes.Element) => void
    inside: (node: HTMLRewriterTypes.Element | HTMLRewriterTypes.Text) => void
    row?: () => void
    end?: () => void
  },
) {
  const open: { inCell: boolean }[] = []
  const inside = (node: HTMLRewriterTypes.Element | HTMLRewriterTypes.Text) => {
    if (open.at(-1)?.inCell) on.inside(node)
  }
  return new HTMLRewriter()
    .on('table', {
      element(element) {
        open.push({ inCell: false })
        on.table?.()
        element.onEndTag(() => {
          open.pop()
          on.end?.()
        })
      },
      text: inside,
    })
    .on('tr', {
      element() {
        const table = open.at(-1)
        if (table) table.inCell = false
        on.row?.()
      },
    })
    .on('td, th', {
      element(element) {
        const table = open.at(-1)
        if (table) table.inCell = true
        on.cell(element)
      },
    })
    .on('a[href], img[alt], button, form, input', { element: inside })
    .transform(new Response(html))
    .text()
}

const span = (value: string | null) => Math.min(Math.max(Number.parseInt(value ?? '1', 10) || 1, 1), 100)

function gridOf(rows: Cell[][]): Grid {
  const grid: Grid = rows.map(() => [])
  rows.forEach((row, y) => {
    let x = 0
    for (const cell of row) {
      while (grid[y]?.[x]) x++
      for (let down = 0; down < cell.rowspan; down++)
        for (let right = 0; right < cell.colspan; right++) if (grid[y + down]) (grid[y + down] as Grid[number])[x + right] = cell
      x += cell.colspan
    }
  })
  return grid
}

/** Every table of the page. A table inside another is one of its own. */
async function tablesOf(html: string, base: string) {
  const tables: Cell[][][] = []
  const open: Cell[][][] = []
  let index = 0
  await throughCells(html, {
    table() {
      const rows: Cell[][] = []
      tables.push(rows)
      open.push(rows)
    },
    end: () => void open.pop(),
    row: () => void open.at(-1)?.push([]),
    cell(element) {
      const cell = {
        index: index++,
        text: '',
        hrefs: [],
        acts: false,
        colspan: span(element.getAttribute('colspan')),
        rowspan: span(element.getAttribute('rowspan')),
      }
      open.at(-1)?.at(-1)?.push(cell)
    },
    inside(node) {
      const cell = open.at(-1)?.at(-1)?.at(-1)
      if (!cell) return
      if (!('tagName' in node)) cell.text += node.text
      else if (node.tagName === 'img') cell.text += ` ${node.getAttribute('alt')} `
      else if (node.tagName === 'a') {
        const href = URL.parse(decode(node.getAttribute('href') ?? ''), base)
        if (href && /^https?:$/.test(href.protocol)) cell.hrefs.push(href.href)
      } else cell.acts = true
    },
  })
  return tables.map(gridOf)
}

/**
 * The cells of a comparison table that are about another company's offer. A line of the table (a row by its first cell,
 * a column by its heading) is another company's when it is headed by that company's name and links that company's site,
 * and nothing of ours. On a page that heads a comparison, it is also when another line is headed by this site's own name,
 * so that the table sets it against the rest. A table with a button or a form in it sells, and is left as it is, and so is
 * one that names a single company this way with nothing to compare it to (a shop's row for a maker's goods).
 */
function othersCells(grid: Grid, own: Set<string>, home: string, compares: boolean) {
  if (grid.flat().some(cell => cell?.acts)) return []
  const ours = (href: string) => siteOf(new URL(href).hostname) === siteOf(new URL(home).hostname)
  const others = (lines: Cell[][]) => {
    const headed = lines.map(line => ({ line, name: plain(line[0]?.text ?? '') })).filter(({ name }) => name)
    const mine = ({ name }: { name: string }) => [...own].some(us => name.includes(us))
    const linked = headed.filter(entry => {
      const hrefs = entry.line.flatMap(cell => cell.hrefs)
      return !mine(entry) && !hrefs.some(ours) && hrefs.some(href => sameName(entry.name, domainName(href)))
    })
    const against = compares && headed.some(({ name }) => own.has(name))
    const theirs = against ? headed.filter(entry => !mine(entry)) : compares || linked.length > 1 ? linked : []
    return theirs.flatMap(({ line }) => line)
  }
  const cells = (line: Grid[number]) => [...new Set(line.filter(cell => cell !== undefined))]
  // a title across the whole table heads nothing: the headings are the first row with cells of its own
  const from = grid.findIndex(row => cells(row).length > 1)
  if (from < 0) return []
  const rows = grid.slice(from)
  const width = Math.max(...rows.map(row => row.length))
  const columns = Array.from({ length: width - 1 }, (_, x) => cells(rows.map(row => row[x + 1])))
  const byRow = others(rows.map(cells))
  // the first column heads the rows, and a table is set out one way: by rows, else by columns
  return byRow.length ? byRow : others(columns)
}

/**
 * The page without what its comparison tables say of other companies' offers: their prices and price lists aren't this
 * site's. Where a table doesn't plainly say whose a line is, the line stays.
 */
export async function withoutOthersOffers(html: string, home: string) {
  if (!/<table/i.test(html)) return html
  const siteName = (await select(html, 'meta[property="og:site_name" i]'))[0]?.attrs.content ?? ''
  const own = new Set([domainName(home), plain(siteName)].filter(name => name.length > 1))
  const compares = (await select(html, 'h1, h2, h3, h4, caption')).some(heading => COMPARISON.test(heading.text))
  const others = new Set((await tablesOf(html, home)).flatMap(grid => othersCells(grid, own, home, compares)).map(cell => cell.index))
  if (!others.size) return html
  let index = 0
  const open: boolean[] = []
  return throughCells(html, {
    table: () => void open.push(false),
    end: () => void open.pop(),
    cell: () => void (open[open.length - 1] = others.has(index++)),
    inside(node) {
      if (!open.at(-1)) return
      if (!('tagName' in node)) node.remove()
      else if (node.tagName === 'a') node.removeAttribute('href')
    },
  })
}
