import { expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { browserEnv, env, hostEnv, setEnv, toolEnv, which, withoutTokens, proxyNote } from './index.ts'

test('relative and empty PATH entries are dropped wherever PATH is read or handed on', () => {
  const restore = setEnv({ PATH: ['', 'node_modules/.bin', '/usr/bin', '.', '/bin', ''].join(delimiter) })
  try {
    for (const path of [env().PATH, toolEnv().PATH, hostEnv().PATH, withoutTokens().PATH, browserEnv().PATH])
      expect(path).toBe(['/usr/bin', '/bin'].join(delimiter))
  } finally {
    restore()
  }
})

test('a PATH with no absolute entry names no folder, not the current one', () => {
  const restore = setEnv({ PATH: `node_modules/.bin${delimiter}` })
  try {
    expect([env().PATH, hostEnv().PATH, toolEnv().PATH]).toEqual(['/dev/null', '/dev/null', '/dev/null'])
  } finally {
    restore()
  }
})

test("a program is looked up on the cleaned PATH: a relative entry finds nothing in the folder it's asked from", async () => {
  const dir = await mkdtemp(join(tmpdir(), 'which-'))
  await mkdir(join(dir, 'node_modules/.bin'), { recursive: true })
  await writeFile(join(dir, 'node_modules/.bin/repo-own-tool'), '#!/bin/sh\n')
  await chmod(join(dir, 'node_modules/.bin/repo-own-tool'), 0o755)
  const restore = setEnv({ PATH: ['node_modules/.bin', '/usr/bin', '/bin'].join(delimiter) })
  try {
    expect(Bun.which('repo-own-tool', { PATH: process.env.PATH, cwd: dir })).not.toBeNull()
    expect([which('repo-own-tool', dir), which('sh', dir) !== null]).toEqual([null, true])
  } finally {
    restore()
  }
})

test("a test's programs read none of the user's git config, even started without an environment", () => {
  const listed = Bun.spawnSync(['git', 'config', '--show-scope', '--list'], { cwd: '/' }).stdout.toString().trim()
  expect(listed).toBe('global\tcredential.helper=')
  expect(Bun.spawnSync(['sh', '-c', 'echo $GIT_CONFIG_NOSYSTEM $HTTPS_PROXY']).stdout.toString().trim()).toBe('1 http://127.0.0.1:9')
})

test("a tool gets the proxy and corepack's network switch this run has, so a test's installs can't reach the network", () => {
  const tool = toolEnv()
  expect(Object.keys(tool).filter(name => name.startsWith('COREPACK_'))).toContain('COREPACK_ENABLE_NETWORK')
  const child = Bun.spawnSync(['sh', '-c', 'echo $COREPACK_ENABLE_NETWORK $http_proxy $https_proxy $all_proxy $HTTPS_PROXY $no_proxy'], { env: tool })
  const nowhere = 'http://127.0.0.1:9'
  expect(child.stdout.toString().trim()).toBe(`0 ${nowhere} ${nowhere} ${nowhere} ${nowhere} localhost,127.0.0.1,::1,.invalid`)
})

test('the note on a proxy that is left out names the variable and not its value', () => {
  const restore = setEnv({ https_proxy: 'http://me:secret@proxy.test:8080', HTTP_PROXY: 'http://proxy.test:8080', HTTPS_PROXY: '', no_proxy: '' })
  try {
    const note = proxyNote() ?? ''
    expect(note).toBe("https_proxy was left out: it holds a sign-in, which a repo's programs don't get")
  } finally {
    restore()
  }
})

test('a proxy that may hold credentials reaches neither a tool nor Chromium', () => {
  const restore = setEnv({ https_proxy: 'http://me:secret@proxy.test:8080', HTTP_PROXY: 'http://proxy.test:8080' })
  try {
    for (const environment of [toolEnv(), browserEnv()]) {
      expect(environment.https_proxy).toBeUndefined()
      expect(environment.HTTP_PROXY).toBe('http://proxy.test:8080')
    }
  } finally {
    restore()
  }
})
