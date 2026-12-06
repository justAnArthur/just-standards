import { expect, test } from 'bun:test'
import { siteUrl } from './details.ts'

test('a website URL: a scheme is added, only public http(s) hosts pass', () => {
  expect(siteUrl('uteg.sk')).toBe('https://uteg.sk')
  expect(siteUrl('https://uteg.sk/sk/')).toBe('https://uteg.sk/sk/')
  for (const bad of [
    'ftp://uteg.sk',
    'http://localhost:3000',
    'http://169.254.169.254/latest',
    'http://10.0.0.1',
    'http://[::1]/',
    'https://user:pw@uteg.sk',
    'http://172.20.1.1',
  ])
    expect(() => siteUrl(bad)).toThrow()
})
