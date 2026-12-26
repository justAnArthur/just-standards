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
    .replace(/\([^()]*\)/g, '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')

/** The name a site's domain carries: `littlewarden` of https://app.little-warden.com/pricing. */
function domainName(url: string) {
  const site = siteOf(new URL(url).hostname)
  return plain(site.slice(0, site.indexOf('.')))
}

/** Longer than this, what a page gives as its site's name is none. */
const MAX_NAME = 200
/** As much of a table's title is read: every table after a heading has it in its own. */
const MAX_TITLE = 500
/** Shorter than this, a name found inside a longer domain says little (`go` in google). */
const MIN_INSIDE = 5
/** A company's name and its domain's: the same, or the name inside it (Fathom, usefathom.com). */
const sameName = (name: string, domain: string) => name === domain || (name.length >= MIN_INSIDE && domain.includes(name))

/**
 * The words a page heads a comparison with other companies with. "Compare" alone is no such word: a shop compares its own
 * plans and models.
 */
const RIVALS =
  /(?<!\p{L})(?:vs\.?|versus|alternatives?|alternativen|alternatívy|alternativy|competitors?|konkuren\p{L}*|wettbewerber|(?:other|iné|jiné|andere) (?:tools|nástroje))(?!\p{L})/iu
/** A table that names where it has each line from is about others: nobody cites a source for their own price. */
const SOURCE = /^(?:sources?|zdroje?|quellen?)$/i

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
    /** A heading, or a table's caption, and its text. */
    title?: (node: HTMLRewriterTypes.Element | HTMLRewriterTypes.Text) => void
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
    .on('h1, h2, h3, h4, h5, h6, caption', { element: node => on.title?.(node), text: node => on.title?.(node) })
    .on('a[href], img[alt], button, form, input', { element: inside })
    .transform(new Response(html))
    .text()
}

const span = (value: string | null) => Math.min(Math.max(Number.parseInt(value ?? '1', 10) || 1, 1), 100)

/** The most places the grids of one page's tables may have: a few bytes of spans can ask for millions. */
const MAX_PLACES = 50_000

/** The table as a grid, and its places; undefined where it would have more than `most`. */
function gridOf(rows: Cell[][], most: number): { grid: Grid; places: number } | undefined {
  const grid: Grid = rows.map(() => [])
  let width = 0
  for (const [y, row] of rows.entries()) {
    let x = 0
    for (const cell of row) {
      while (grid[y]?.[x]) x++
      width = Math.max(width, x + cell.colspan)
      if (width * rows.length > most) return undefined
      for (let down = 0; down < cell.rowspan; down++)
        for (let right = 0; right < cell.colspan; right++) if (grid[y + down]) (grid[y + down] as Grid[number])[x + right] = cell
      x += cell.colspan
    }
  }
  return { grid, places: width * rows.length }
}

/**
 * The page's tables, each with its title: the last heading before it and its caption. A table inside another is one of its
 * own. One too large for what is left of MAX_PLACES is left out, and so read as the site's own.
 */
async function tablesOf(html: string, base: string) {
  const tables: { rows: Cell[][]; title: string }[] = []
  const open: typeof tables = []
  let heading = ''
  let inCaption = false
  let index = 0
  await throughCells(html, {
    table() {
      const table = { rows: [], title: heading }
      tables.push(table)
      open.push(table)
    },
    end: () => void open.pop(),
    row: () => void open.at(-1)?.rows.push([]),
    title(node) {
      if ('tagName' in node) {
        inCaption = node.tagName === 'caption'
        if (!inCaption) heading = ''
      } else if (!inCaption) heading += node.text
      else {
        const table = open.at(-1)
        if (table) table.title += node.text
      }
    },
    cell(element) {
      const cell = {
        index: index++,
        text: '',
        hrefs: [],
        acts: false,
        colspan: span(element.getAttribute('colspan')),
        rowspan: span(element.getAttribute('rowspan')),
      }
      open.at(-1)?.rows.at(-1)?.push(cell)
    },
    inside(node) {
      const cell = open.at(-1)?.rows.at(-1)?.at(-1)
      if (!cell) return
      if (!('tagName' in node)) cell.text += node.text
      else if (node.tagName === 'img') cell.text += ` ${node.getAttribute('alt')} `
      else if (node.tagName === 'a') {
        const href = URL.parse(decode(node.getAttribute('href') ?? ''), base)
        if (href && /^https?:$/.test(href.protocol)) cell.hrefs.push(href.href)
      } else cell.acts = true
    },
  })
  let left = MAX_PLACES
  return tables.flatMap(({ rows, title }) => {
    const table = gridOf(rows, left)
    if (!table) return []
    left -= table.places
    return [{ grid: table.grid, rivals: RIVALS.test(decode(title.slice(0, MAX_TITLE))) }]
  })
}

/**
 * The cells of a comparison table that are about another company's offer. Only a table that says it compares companies is
 * read: under a heading that names rivals, or with a column of sources. In it, a line (a row by its first cell, a column
 * by its heading) is another company's when it is headed by that company's name and links that company's site, and
 * nothing of ours; under a heading that names rivals also when another line is headed by this site's own name. A table
 * with a button or a form in it sells, and is left as it is.
 */
function othersCells(grid: Grid, own: Set<string>, home: string, rivals: boolean) {
  if (grid.flat().some(cell => cell?.acts)) return []
  const cells = (line: Grid[number]) => [...new Set(line.filter(cell => cell !== undefined))]
  // a title across the whole table heads nothing: the headings are the first row with cells of its own
  const from = grid.findIndex(row => cells(row).length > 1)
  if (from < 0) return []
  const rows = grid.slice(from)
  if (!rivals && !cells(rows[0] ?? []).some(cell => SOURCE.test(cell.text.trim()))) return []
  const ours = (href: string) => siteOf(new URL(href).hostname) === siteOf(new URL(home).hostname)
  const others = (lines: Cell[][], headings?: Cell[]) => {
    const headed = lines.map(line => ({ line, name: plain(line[0]?.text ?? '') })).filter(({ name }) => name)
    const mine = ({ name }: { name: string }) => [...own].some(us => name.includes(us))
    // the site's name in the corner titles the table, and heads no line of it
    const against = rivals && headed.some(({ line, name }) => line !== headings && own.has(name))
    const theirs = headed.filter(entry => {
      if (mine(entry) || entry.line === headings) return false
      const hrefs = entry.line.flatMap(cell => cell.hrefs)
      return against || (!hrefs.some(ours) && hrefs.some(href => sameName(entry.name, domainName(href))))
    })
    return theirs.flatMap(({ line }) => line)
  }
  const width = Math.max(...rows.map(row => row.length))
  const columns = Array.from({ length: width - 1 }, (_, x) => cells(rows.map(row => row[x + 1])))
  const lines = rows.map(cells)
  const byRow = others(lines, lines[0])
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
  const own = new Set([domainName(home), siteName.length > MAX_NAME ? '' : plain(siteName)].filter(name => name.length > 1))
  const others = new Set((await tablesOf(html, home)).flatMap(({ grid, rivals }) => othersCells(grid, own, home, rivals)).map(cell => cell.index))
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
