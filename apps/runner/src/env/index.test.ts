import { describe, expect, test } from 'bun:test'
import { env, expandHome, settings, tildify } from './index.ts'

describe('env', () => {
  test('defaults: the hosted app, ~/.config/just-standards-runner and ~/Projects', () => {
    const e = env({ HOME: '/home/me' })
    expect(e.JUST_STANDARDS_URL).toBe('https://just-standards.vercel.app')
    expect(e.RUNNER_CONFIG_DIR).toBe('~/.config/just-standards-runner')
    expect(e.RUNNER_SCAN_ROOTS).toBe('~/Projects')
    expect(settings(e)).toEqual({
      url: 'https://just-standards.vercel.app',
      home: '/home/me',
      configDir: '/home/me/.config/just-standards-runner',
      scanRoots: ['/home/me/Projects'],
      dataDir: '/home/me/.local/share/just-standards-runner',
      standardsBin: 'standards',
    })
  })

  test('scan roots are comma-separated, ~ expanded, blanks dropped; the URL loses its trailing slash', () => {
    const s = settings(env({ HOME: '/home/me', RUNNER_SCAN_ROOTS: '~/code, /srv/repos ,,', JUST_STANDARDS_URL: 'http://localhost:3000/' }))
    expect(s.scanRoots).toEqual(['/home/me/code', '/srv/repos'])
    expect(s.url).toBe('http://localhost:3000')
  })

  test('a wrong value fails with the variable name', () => {
    expect(() => env({ JUST_STANDARDS_URL: 'not a url' })).toThrow(/JUST_STANDARDS_URL/)
  })

  test('paths under home are written with ~', () => {
    expect(tildify('/home/me/Projects/a', '/home/me')).toBe('~/Projects/a')
    expect(tildify('/home/me', '/home/me')).toBe('~')
    expect(tildify('/srv/a', '/home/me')).toBe('/srv/a')
    expect(tildify('/home/meow/a', '/home/me')).toBe('/home/meow/a')
    expect(expandHome('~', '/home/me')).toBe('/home/me')
  })

  test('the app is reached over https, or http only on this machine', () => {
    expect(() => env({ JUST_STANDARDS_URL: 'http://evil.example.com' })).toThrow(/https/)
    expect(env({ JUST_STANDARDS_URL: 'http://localhost:3000' }).JUST_STANDARDS_URL).toBe('http://localhost:3000')
  })
})
