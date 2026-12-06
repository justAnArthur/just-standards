import { expect, test } from 'bun:test'
import { NETWORK_POLICY } from './sandbox.ts'

// The Sandbox API answers 400 "Invalid CIDR" to IPv6 ranges, which failed every run before any check started.
test('the sandbox network policy lists only IPv4 CIDRs, which the Sandbox API accepts', () => {
  for (const cidr of NETWORK_POLICY.subnets.deny) expect(cidr).toMatch(/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/)
})

test('the private, loopback, metadata and CGNAT ranges stay denied', () => {
  expect(NETWORK_POLICY.subnets.deny).toEqual(
    expect.arrayContaining(['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16', '100.64.0.0/10']),
  )
})
