import { expect, test } from 'bun:test'
import { trackerOf, trackingCookie } from './trackers.ts'

test("a tracker served from the site's own host (a first-party CNAME) is known by its own file and endpoint names", () => {
  expect(trackerOf('https://ext.manufactum.de/js/exactag.js')).toBe('Exactag')
  expect(trackerOf('https://ctagm.tchibo.de/js/exactag.js')).toBe('Exactag')
  expect(trackerOf('https://m.exactag.com/pi.aspx?campaign=1')).toBe('Exactag')
  expect(trackingCookie({ name: 'exactag_new_user', domain: '.manufactum.de' }, 'manufactum.de')).toBe('Exactag')
})

test('a page that only mentions the vendor is no tracker', () => {
  expect(trackerOf('https://www.example.de/blog/exactag-review/')).toBeUndefined()
  expect(trackingCookie({ name: 'session', domain: 'www.manufactum.de' }, 'manufactum.de')).toBeUndefined()
})

test("Consent Mode's cookieless ping (gcs=G100) is a tracker firing: it reads the device before consent (EDPB Guidelines 2/2023)", () => {
  expect(trackerOf('https://region1.google-analytics.com/g/collect?v=2&tid=G-1&gcs=G100')).toBe('Google Analytics (cookieless ping, gcs=G100)')
  expect(trackerOf('https://region1.google-analytics.com/g/collect?v=2&tid=G-1&gcs=G111')).toBe('Google Analytics')
})
