import { afterAll, describe, expect, test } from 'bun:test'
import type { Context } from 'just-standards/sdk'
import domainExpiry, { judge, rdapExpiry, registrable, WHOIS_SERVERS, whois, whoisExpiry, whoisServer } from './check.ts'

const now = new Date('2026-11-21T00:00:00Z')

describe('the parts', () => {
  test('the registrable domain, or the platform', () => {
    expect(registrable('www.avis.sk')).toEqual({ domain: 'avis.sk' })
    expect(registrable('shop.acme.co.uk')).toEqual({ domain: 'acme.co.uk' })
    expect(registrable('justanarthur.github.io')).toEqual({ platform: 'github.io' })
    expect(registrable('my-app.vercel.app')).toEqual({ platform: 'vercel.app' })
  })
  test('expiry from RDAP and from the WHOIS formats registries use', () => {
    expect(
      rdapExpiry({
        events: [
          { eventAction: 'registration', eventDate: '2016-06-12T22:03:49Z' },
          { eventAction: 'expiration', eventDate: '2027-06-12T22:03:49Z' },
        ],
      }),
    ).toEqual(new Date('2027-06-12T22:03:49Z'))
    expect(rdapExpiry({ events: [] })).toBeUndefined()
    expect(whoisExpiry('Domain:      avis.sk\nCreated:     2013-06-15\nValid Until:                  2027-06-15\n')).toEqual(new Date('2027-06-15'))
    expect(whoisExpiry('Registry Expiry Date: 2027-01-03T23:59:59Z')).toEqual(new Date('2027-01-03T23:59:59Z'))
    expect(whoisExpiry('expire:  15.06.2027')).toEqual(new Date(Date.UTC(2027, 5, 15)))
    expect(whoisExpiry('% No entries found')).toBeUndefined()
  })
  test('60 days or more pass', () => {
    expect(judge('avis.sk', { expires: new Date('2027-06-15'), source: 'WHOIS whois.sk-nic.sk' }, now)).toEqual({
      state: 'pass',
      evidence: 'avis.sk is registered until 2027-06-15, 206 days from now (WHOIS whois.sk-nic.sk)',
    })
    expect(judge('a.sk', { expires: new Date('2026-12-21'), source: 'RDAP x' }, now).evidence).toContain('expires in 30 days (2026-12-21, RDAP x), under 60')
    expect(judge('a.sk', { expires: new Date('2026-11-01'), source: 'RDAP x' }, now).evidence).toContain('expired 20 days ago')
  })
})

// A WHOIS server on a local port: IANA's answer for a TLD, and a registry's for a domain.
const tcp = Bun.listen({
  hostname: '127.0.0.1',
  port: 0,
  socket: {
    data(socket, data) {
      const query = data.toString().trim()
      socket.end(query === 'sk' ? 'domain:       SK\nwhois:        whois.sk-nic.sk\n' : `Domain: ${query}\nValid Until: 2027-06-15\n`)
    },
  },
})
afterAll(() => tcp.stop(true))

test('a WHOIS query over TCP, and the registry IANA names', async () => {
  const ask = (server: string, query: string) => whois('127.0.0.1', query, tcp.port).then(text => `${server}\n${text}`)
  expect(await whoisServer('sk', ask)).toBe('whois.sk-nic.sk')
  expect(whoisExpiry(await whois('127.0.0.1', 'avis.sk', tcp.port))).toEqual(new Date('2027-06-15'))
})

test('junk: a site on a platform subdomain is not applicable, not a pass; localhost is an error', async () => {
  const ctx = (url: string) => ({ asset: { id: 'site', kind: 'website', url } }) as Context
  for (const url of ['https://justanarthur.github.io/modo/ui/', 'https://my-app.vercel.app/']) {
    expect(await domainExpiry(ctx(url), now)).toMatchObject({
      state: 'na',
      evidence: expect.stringContaining("the platform's domain, not one the business registers"),
    })
  }
  expect((await domainExpiry(ctx('http://localhost:3000'), now)).state).toBe('error')
})

test("junk: a date in a remark, a reseller's later date, and an expiry no registry gives", () => {
  expect(whoisExpiry('% Expires: 2030-01-01 (this notice)\n>>> Last update: 2026-11-21\n')).toBeUndefined()
  // the registry's date wins over the registrar's, wherever each line is
  expect(whoisExpiry('Registrar Registration Expiration Date: 2030-01-01\nRegistry Expiry Date: 2026-12-01T00:00:00Z\n')).toEqual(
    new Date('2026-12-01T00:00:00Z'),
  )
  expect(judge('a.sk', { expires: new Date('2099-01-01'), source: 'WHOIS x' }, now)).toMatchObject({ state: 'error' })
})

// EURid's port-43 answer for a .eu domain (disclaimer cut): the record, its registrar, and no expiry date at all.
const EURID = `% The WHOIS service offered by EURid and the access to the records
% in the EURid WHOIS database are provided for information purposes only.
%
% WHOIS infinityforwarding.eu
Domain: infinityforwarding.eu
Script: LATIN

Registrant:
        NOT DISCLOSED!
        Visit www.eurid.eu for the web-based WHOIS.

Technical:
        Organisation: Websupport s. r. o.
        Language: en

Registrar:
        Name: WebSupport s.r.o.
        Website: https://www.websupport.sk/

Name servers:
        ns1.websupport.sk
`

describe('.eu: no RDAP, and a WHOIS that publishes no expiry', () => {
  const site = { asset: { id: 'site', kind: 'website', url: 'https://www.infinityforwarding.eu/' } } as Context
  const noRdap = async () => undefined
  const asked: string[] = []
  const eurid = async (server: string, query: string) => {
    asked.push(`${server} ${query}`)
    if (server === 'whois.iana.org') return 'domain:       EU\nwhois:        whois.eu\n'
    return query === 'infinityforwarding.eu' ? EURID : '% WHOIS gone.eu\nStatus: AVAILABLE\n'
  }

  test('a registered .eu domain is not applicable, with why and who knows the date; never an error', async () => {
    expect(await domainExpiry(site, now, eurid, noRdap)).toEqual({
      state: 'na',
      evidence:
        'the .eu registry publishes no expiry date: WHOIS whois.eu lists infinityforwarding.eu without one, and .eu has no RDAP. Its registrar, WebSupport s.r.o., knows when it lapses: keep auto-renewal on there',
    })
    expect(asked).toEqual(['whois.iana.org eu', 'whois.eu infinityforwarding.eu'])
  })

  test('junk: an answer without the domain’s record (not registered) is still an error, not a pass or n/a', async () => {
    const gone = { asset: { id: 'site', kind: 'website', url: 'https://gone.eu/' } } as Context
    expect(await domainExpiry(gone, now, eurid, noRdap)).toMatchObject({
      state: 'error',
      evidence: expect.stringContaining('WHOIS whois.eu states no expiry for gone.eu'),
    })
  })

  test('IANA’s WHOIS not answering falls back to the server known for the TLD, port 43', async () => {
    const ianaDown = async (server: string, query: string) => {
      if (server === 'whois.iana.org') throw new Error('no answer from whois.iana.org within 10 s')
      return eurid(server, query)
    }
    expect(WHOIS_SERVERS.eu).toBe('whois.eu')
    expect(await whoisServer('eu', ianaDown)).toBe('whois.eu')
    expect((await domainExpiry(site, now, ianaDown, noRdap)).state).toBe('na')
    // a TLD with no known server still says IANA's failure
    expect(whoisServer('zz', ianaDown)).rejects.toThrow('whois.iana.org')
  })

  test('a .eu-style WHOIS that does state a date is judged on it', async () => {
    const dated = async (server: string, query: string) => (server === 'whois.iana.org' ? 'whois: whois.eu\n' : `Domain: ${query}\nExpiry Date: 2027-03-01\n`)
    expect(await domainExpiry(site, now, dated, noRdap)).toMatchObject({ state: 'pass', evidence: expect.stringContaining('until 2027-03-01') })
  })
})
