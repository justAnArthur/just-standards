import { afterAll, expect, test } from 'bun:test'
import { type Check, http } from 'just-standards/sdk'
import { html, site } from 'just-standards/sdk/testing/web'

const { check } = Bun.YAML.parse(await Bun.file(`${import.meta.dir}/item.yml`).text()) as { check: Extract<Check, { kind: 'http' }> }
const ld = (...data: unknown[]) => data.map(node => `<script type="application/ld+json">${JSON.stringify(node)}</script>`).join('')
const org = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'Acme Rentals',
  url: 'https://acme.example/',
  logo: 'https://acme.example/logo.png',
}
const website = { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Acme Rentals', url: 'https://acme.example/' }
const footer = '<footer>© Acme Rentals, Bratislava</footer>'

const servers = {
  good: site({ '/': html(ld({ '@context': 'https://schema.org', '@graph': [org, website] }), footer) }),
  bare: site({ '/': html(ld({ '@type': 'Organization' }, website), footer) }),
  invisible: site({ '/': html(ld({ ...org, name: 'Acme Holdings International' }, website), footer) }),
  noWebsite: site({ '/': html(ld(org), footer) }),
}
afterAll(() => Object.values(servers).forEach(s => s.server.stop(true)))
const outcome = (name: keyof typeof servers) => http(check, servers[name].ctx())

test('an Organization and a WebSite with a name and URL, the name on the page, pass', async () => {
  expect((await outcome('good')).state).toBe('pass')
})

test('junk: {"@type":"Organization"} and nothing else fails', async () => {
  expect(await outcome('bare')).toMatchObject({ state: 'fail', evidence: expect.stringContaining('Organization JSON-LD on') })
  expect((await outcome('bare')).evidence).toContain('has no name, url')
})

test("junk: a name the page doesn't show fails", async () => {
  expect((await outcome('invisible')).evidence).toContain(`Organization name "Acme Holdings International" on`)
})

test('no WebSite fails', async () => {
  expect((await outcome('noWebsite')).evidence).toContain('no WebSite JSON-LD')
})
