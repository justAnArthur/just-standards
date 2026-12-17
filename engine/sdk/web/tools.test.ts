import { expect, test } from 'bun:test'
import { TOOL_HOSTS, toolOf } from './tools.ts'

test('a tool is known by its host and its subdomains, as a URL or a string', () => {
  expect(toolOf('https://calendly.com/acme/30min')).toBe('booking')
  expect(toolOf(new URL('https://acme.youcanbook.me/'))).toBe('booking')
  expect(toolOf('https://buy.stripe.com/test_123')).toBe('checkout')
  expect(toolOf('https://TALLY.so/r/abc')).toBe('form')
  expect(toolOf('https://cal.com./acme')).toBe('booking')
})

test("junk: a lookalike host, another Stripe host, the site's own page or no URL is no tool", () => {
  expect(toolOf('https://notcal.com/acme')).toBeUndefined()
  expect(toolOf('https://calendly.com.evil.test/acme')).toBeUndefined()
  expect(toolOf('https://stripe.com/pricing')).toBeUndefined()
  expect(toolOf('https://acme.test/book')).toBeUndefined()
  expect(toolOf('/book')).toBeUndefined()
})

test('every host is a bare lower-case host, in one kind only', () => {
  const hosts = Object.values(TOOL_HOSTS).flat()
  expect(new Set(hosts).size).toBe(hosts.length)
  for (const host of hosts) expect(host).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/)
})
