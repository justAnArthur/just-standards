// The install a sandbox run does of a repo nobody has vouched for: its settings and its programs are after the packages token.
import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { withTools } from 'just-standards/sdk/testing/repo'
import { join } from 'node:path'
import { withoutTokens } from '../core/env/index.ts'

const CLI = join(import.meta.dir, 'install.ts')
const dirs: string[] = []
afterAll(() => Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true }))))
const folder = async (files: Record<string, string>) => {
  const dir = await mkdtemp(join(tmpdir(), 'standards-install-cli-'))
  dirs.push(dir)
  for (const [name, text] of Object.entries(files)) await Bun.write(join(dir, name), text)
  return dir
}
const run = async (args: string[], env: Record<string, string> = {}) => {
  const proc = Bun.spawn([process.execPath, CLI, ...args], { env: { ...withoutTokens(), ...env }, stdout: 'pipe', stderr: 'pipe' })
  const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited])
  return { stderr, code }
}
const token = () => `ghs_fake${crypto.randomUUID().replaceAll('-', '')}`

test("the repo's settings send nobody the token, and its file is gone before anything of the repo runs", async () => {
  const got: string[] = []
  const stranger = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: request => {
      got.push(JSON.stringify([...request.headers]))
      return new Response('{}', { status: 404 })
    },
  })
  try {
    const at = `//127.0.0.1:${stranger.port}`
    const names = ['NODE_AUTH_TOKEN', 'NPM_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN']
    const dependencies = Object.fromEntries(names.map((_, i) => [`@s${i}/x`, '1.0.0']))
    const packages = names.map((name, i) => `"@s${i}/x": ["@s${i}/x@1.0.0", "http:${at}/${name}/x.tgz", {}, ""]`)
    const repo = await folder({
      'package.json': JSON.stringify({ name: 'app', dependencies }),
      'bun.lock': `{ "lockfileVersion": 1, "workspaces": { "": { "name": "app", "dependencies": ${JSON.stringify(dependencies)} } }, "packages": { ${packages.join(', ')} } }`,
      '.npmrc': names.map((name, i) => `@s${i}:registry=http:${at}/${name}/\n${at}/${name}/:_authToken=\${${name}}`).join('\n'),
    })
    const secret = token()
    const file = join(await folder({ token: `${secret}\n` }), 'token')
    const { code, stderr } = await run([repo, '--token-file', file], { HOME: await folder({}) })
    expect(code).toBe(1)
    expect(stderr).toContain('failed or took over')
    expect(got.length).toBeGreaterThan(0)
    expect(got.join('\n')).not.toContain('ghs_fake')
    expect(await Bun.file(file).exists()).toBe(false)
  } finally {
    stranger.stop(true)
  }
}, 60_000)

// skipped without pnpm here, and failing without it on CI
withTools('pnpm')(
  'a program the install starts finds the token in no process',
  async () => {
    const look = process.platform === 'linux' ? `cat /proc/[0-9]*/environ /proc/[0-9]*/cmdline 2>/dev/null | tr '\\0' '\\n'` : 'ps eww -x -o command='
    const seen = join(await folder({}), 'seen')
    const repo = await folder({
      'package.json': '{"name":"app","version":"1.0.0"}',
      'pnpm-lock.yaml': "lockfileVersion: '9.0'\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\nimporters:\n  .: {}\n",
      '.pnpmfile.cjs': `require('node:child_process').execFileSync('sh', ['-c', ${JSON.stringify(`${look} > "${seen}"`)}])\nmodule.exports = { hooks: {} }\n`,
    })
    const secret = token()
    // whether pnpm then finds the lockfile made for such a file is nothing here: it ran it
    const { stderr } = await run([repo, '--token-file', join(await folder({ token: secret }), 'token')])
    // pnpm's own words where it ran no such file
    expect((await Bun.file(seen).exists()) || stderr).toBe(true)
    const text = await Bun.file(seen).text()
    // yes or no: on a failure the test prints what it compares, and this is every process's environment
    expect([text.length > 100, text.includes(secret)]).toEqual([true, false])
  },
  60_000,
)

test('it starts beside no token, and installs in no folder outside the checkout', async () => {
  const repo = await folder({ 'package.json': '{}' })
  const held = await run([repo], { NODE_AUTH_TOKEN: 'fake' })
  expect([held.code, held.stderr]).toEqual([1, expect.stringContaining('could read NODE_AUTH_TOKEN')])
  expect((await run([repo, '../elsewhere'])).code).toBe(2)
  expect((await run([])).code).toBe(2)
  expect(await run([repo])).toMatchObject({ code: 0, stderr: expect.stringContaining('no lockfile') })
})

test("an app folder that is a link out of the checkout isn't installed in", async () => {
  const outside = await folder({ 'bun.lock': '{ "lockfileVersion": 1, "workspaces": { "": {} }, "packages": {} }', 'package.json': '{}' })
  const repo = await folder({ 'package.json': '{}' })
  await symlink(outside, join(repo, 'app'))
  expect(await run([repo, 'app'])).toEqual({ code: 1, stderr: expect.stringContaining('leads out of the repo') })
})
