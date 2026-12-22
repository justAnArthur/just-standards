import { describe, expect, spyOn, test } from 'bun:test'
import { env, expandHome, settings, tildify } from './index.ts'

test('without the just-standards installed beside it the runner starts nothing, whatever standards is on PATH', () => {
  const missing = spyOn(Bun, 'resolveSync').mockImplementation(() => {
    throw new Error('Cannot find module')
  })
  try {
    expect(() => settings(env({ HOME: '/home/me' }))).toThrow('isn’t installed beside the runner')
    expect(settings(env({ HOME: '/home/me', STANDARDS_BIN: '/opt/standards' })).standards).toEqual(['/opt/standards'])
  } finally {
    missing.mockRestore()
  }
})

describe('env', () => {
  test('defaults: the hosted app, ~/.config/just-standards-runner and ~/Projects', () => {
    const e = env({ HOME: '/home/me' })
    expect(e.JUST_STANDARDS_URL).toBe('https://just-standards.vercel.app')
    expect(e.RUNNER_CONFIG_DIR).toBe('~/.config/just-standards-runner')
    expect(e.RUNNER_SCAN_ROOTS).toBe('~/Projects')
    expect(settings(e, () => ['/bin/bun', '/lib/just-standards/engine/cli/standards.ts'])).toEqual({
      url: 'https://just-standards.vercel.app',
      home: '/home/me',
      configDir: '/home/me/.config/just-standards-runner',
      scanRoots: ['/home/me/Projects'],
      dataDir: '/home/me/.local/share/just-standards-runner',
      standards: ['/bin/bun', '/lib/just-standards/engine/cli/standards.ts'],
    })
  })

  test('the CLI is the just-standards installed with the runner, run by this Bun; STANDARDS_BIN replaces it', () => {
    const [sh, start, bun, cli] = settings(env({ HOME: '/home/me' })).standards
    // Bun starts away from the folder it is given in
    expect([sh, start]).toEqual(['/bin/sh', expect.stringMatching(/\/engine\/cli\/start\.sh$/)])
    expect(bun).toBe(process.execPath)
    expect(cli).toMatch(/\/engine\/cli\/standards\.ts$/)
    expect(Bun.file(cli as string).size).toBeGreaterThan(0)
    expect(settings(env({ HOME: '/home/me', STANDARDS_BIN: 'standards' })).standards).toEqual(['standards'])
    expect(settings(env({ HOME: '/home/me', STANDARDS_BIN: '~/bin/standards' })).standards).toEqual(['/home/me/bin/standards'])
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
