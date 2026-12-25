import { expect, test } from 'bun:test'
import { LinkProblem } from 'just-standards/schema'
import { linksFound } from './found-links.ts'

const page = (n: number) => ({ url: `https://acme.example/${n}/${'p'.repeat(700)}` })
const link = (n: number, pages: number) => ({
  href: `https://acme.example/gone-${n}/${'g'.repeat(700)}#part`,
  status: 404,
  on: Array.from({ length: pages }, (_, at) => ({ page: page(at), text: ` see\u0000\n here ${'t'.repeat(300)}` })),
})

test('whatever a site is made of, the links keep to every limit, and say how many there are', () => {
  const { links, links_total } = linksFound(Array.from({ length: 150 }, (_, n) => link(n, 30)))
  expect(links_total).toBe(150)
  expect(Buffer.byteLength(JSON.stringify(links))).toBeLessThanOrEqual(64 * 1024)
  expect(links!.length).toBeGreaterThan(2)
  for (const one of links!) {
    expect(LinkProblem.parse(one)).toEqual(one)
    expect([one.pages.length, one.pages_total]).toEqual([20, 30])
    expect(one.pages[0]!.text).toStartWith('see here ttt')
  }
})

test('short ones are a hundred at most; none is no key', () => {
  const short = { href: 'https://acme.example/gone', status: 0, on: [{ page: { url: 'https://acme.example/' }, text: '' }] }
  expect(linksFound(Array.from({ length: 101 }, () => short))).toMatchObject({ links: { length: 100 }, links_total: 101 })
  expect(linksFound([])).toEqual({})
})
