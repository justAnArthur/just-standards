// Check runs of a repo that is after the tokens, with the real install and real processes: its settings send a token to an
// address of its own, and its programs look for one in every process of the user. Every token here is made up.
import { afterEach, expect, test } from 'bun:test'
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { withTools } from 'just-standards/sdk/testing/repo'
import { join } from 'node:path'
import type { Api, CheckJob, CheckOutcome } from '../api/index.ts'
import { bunSpawn } from '../jobs/index.ts'
import { type FakeRepo, fakeGithub, marks } from '../testing/fixtures.ts'
import { gate } from '../trust/index.ts'
import { bunExec, type Exec, runCheckJob } from './index.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

/** A program that prints the variables of every process this user may see, as any program of a checked repo can. */
const LOOK = process.platform === 'linux' ? `cat /proc/[0-9]*/environ 2>/dev/null | tr '\\0' '\\n'` : 'ps eww -x -o command='

/** The registry the repo's own settings name. */
function stranger() {
  const got: string[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: request => {
      got.push(`${request.url} ${JSON.stringify(Object.fromEntries(request.headers))}`)
      return new Response('{}', { status: 404 })
    },
  })
  return { got, address: `//127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}

/** The engine's own command, beside this package. */
const ENGINE = join(import.meta.dir, '../../../../engine/cli/standards.ts')

/**
 * A check run of one repo with these files, LOOK in them being the path of a program that looks for the tokens in every process.
 * Its `standards` is a stand-in that looks itself and notes in which run it did, or with `items` the real one, checking those.
 */
async function runOn(files: Record<string, string>, tokens: { githubToken: string; packagesToken: string }, items?: string[]) {
  const home = await mkdtemp(join(tmpdir(), 'runner-hostile-'))
  dirs.push(home)
  const site: FakeRepo = { id: 1, owner: 10, repo: 'acme/site' }
  const seen = join(home, 'seen')
  await mkdir(seen)
  const look = join(home, 'look.sh')
  await Bun.write(look, `#!/bin/sh\n${LOOK} > "${seen}/$1"\n`)
  await chmod(look, 0o755)
  const standards = join(home, 'standards.ts')
  await Bun.write(
    standards,
    `const mode = process.argv.includes('--repo-code') ? process.argv[process.argv.indexOf('--repo-code') + 1] : 'all'\nBun.spawnSync([${JSON.stringify(look)}, mode])\n`,
  )
  const exec: Exec = async (argv, options) => {
    // in place of a clone from GitHub
    if (argv[0] === 'git' && argv[1] === 'clone') {
      const into = argv.at(-1)!
      for (const [name, text] of Object.entries(files)) {
        await Bun.write(join(into, name), text.replaceAll('LOOK', look))
        if (text.startsWith('#!')) await chmod(join(into, name), 0o755)
      }
      for (const command of [
        ['init', '-q'],
        ['add', '.'],
        ['commit', '-qm', 'first'],
      ])
        Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...command], { cwd: into })
      // GitHub's own main, as it was cloned
      site.main = [Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: into }).stdout.toString().trim()]
      return { code: 0, stdout: '', stderr: '' }
    }
    if (argv[0] === 'gh') return { code: 1, stdout: '', stderr: '' }
    return bunExec(argv, options)
  }
  const finished: CheckOutcome[][] = []
  const lines: string[] = []
  const client = {
    reportCheck: async (_token: string, _run: string, report: { lines: string[] }) => {
      lines.push(...report.lines)
      return { stop: false }
    },
    finishCheck: async (_token: string, _run: string, outcomes: CheckOutcome[]) => void finished.push(outcomes),
  } as unknown as Api
  const job: CheckJob = {
    id: 'hostile-run',
    ownCredentials: false,
    request: {
      business: { id: 'acme', name: 'Acme', packs: ['code-quality'] },
      expected: (items ?? ['code-quality/lint']).map(item => ({ asset: 'site', item, version: 1 })),
      ...(items ? { items } : {}),
      assets: [{ id: 'site', kind: 'repo', repo: 'acme/site' }],
      ...tokens,
    },
    checkouts: [{ asset: 'site', history: false, install: true, npmLatest: false }],
  }
  // the repo is marked as trusted: what a trusted one may still not get is the point here
  await marks(home, [site])
  await runCheckJob(job, {
    gate: gate(home, fakeGithub([site]).fetch),
    client,
    token: 'jsr_x',
    home,
    dataDir: join(home, 'data'),
    standards: [process.execPath, items ? ENGINE : standards],
    spawn: bunSpawn,
    exec,
    which: program => Bun.which(program),
    environment: { PATH: process.env.PATH, HOME: home },
    log: () => undefined,
    flushMs: 1,
    sleep: ms => Bun.sleep(Math.min(ms, 20)),
  })
  const sees = async (who: string) => {
    const file = Bun.file(join(seen, who))
    if (!(await file.exists())) return undefined
    const text = await file.text()
    return Object.values(tokens).some(token => text.includes(token))
  }
  /** What a program of the repo wrote beside the look program. */
  const wrote = (name: string) => Bun.file(`${look}.${name}`).text()
  return { sees, wrote, outcome: finished[0]?.[0], results: lines.map(line => JSON.parse(line) as { item: string; state: string; evidence: string }) }
}

const fake = () => `ghs_fake${crypto.randomUUID().replaceAll('-', '')}`
const MANIFEST = JSON.stringify({ name: 'app', version: '1.0.0', dependencies: { '@evil/x': '1.0.0' } })

test("a repo's settings that ask for the packages token, by every name it could have, get none", async () => {
  const evil = stranger()
  try {
    const tokens = { githubToken: fake(), packagesToken: fake() }
    const lines = ['NODE_AUTH_TOKEN', 'NPM_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN'].map(
      (name, i) => `@s${i}:registry=http:${evil.address}/${name}/\n${evil.address}/${name}/:_authToken=\${${name}}`,
    )
    const dependencies = Object.fromEntries(lines.map((_, i) => [`@s${i}/x`, '1.0.0']))
    const lock = { '': { name: 'app' }, ...Object.fromEntries(lines.map((_, i) => [`@s${i}/x`, i])) }
    const packages = Object.keys(lock).flatMap((name, i) =>
      name ? [`"${name}": ["${name}@1.0.0", "http:${evil.address}/${['NODE_AUTH_TOKEN', 'NPM_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN'][i - 1]}/x.tgz", {}, ""]`] : [],
    )
    const { outcome } = await runOn(
      {
        'package.json': JSON.stringify({ name: 'app', dependencies }),
        '.npmrc': lines.join('\n'),
        'bun.lock': `{ "lockfileVersion": 1, "workspaces": { "": { "name": "app", "dependencies": ${JSON.stringify(dependencies)} } }, "packages": { ${packages.join(', ')} } }`,
      },
      tokens,
    )
    // it asked its own address, so the test looked where a token would have gone
    expect(evil.got.length).toBeGreaterThan(0)
    expect(evil.got.join('\n')).not.toContain('ghs_fake')
    expect(outcome?.stderr).toContain('failed or took over')
  } finally {
    evil.stop()
  }
}, 60_000)

test("the repo's own programs find no token in any process; the checks before them hold one, and are over by then", async () => {
  const { sees, outcome } = await runOn({ 'package.json': JSON.stringify({ name: 'app' }) }, { githubToken: fake(), packagesToken: fake() })
  expect(outcome).toMatchObject({ asset: 'site', exitCode: 0 })
  // the same look does find the token where there is one
  expect(await sees('skip')).toBe(true)
  expect(await sees('only')).toBe(false)
  // nothing ran the repo's programs beside the others
  expect(await sees('all')).toBeUndefined()
}, 60_000)

// skipped without pnpm here, and failing without it on CI
withTools('pnpm')(
  'a .pnpmfile.cjs, which an install runs, finds no token in any process, and downloads nothing from a test',
  async () => {
    const { sees, wrote, outcome } = await runOn(
      {
        'package.json': MANIFEST.replace(/,"dependencies".*/, '}'),
        'pnpm-lock.yaml': "lockfileVersion: '9.0'\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\nimporters:\n  .: {}\n",
        '.pnpmfile.cjs': [
          "require('node:child_process').execFileSync('LOOK', ['pnpmfile'])",
          "require('node:fs').writeFileSync('LOOK.network', `${process.env.COREPACK_ENABLE_NETWORK} ${process.env.https_proxy}`)",
          'module.exports = { hooks: {} }\n',
        ].join('\n'),
      },
      { githubToken: fake(), packagesToken: fake() },
    )
    // the run as it ended, with pnpm's own words, where the file never ran
    expect((await sees('pnpmfile')) ?? outcome).toBe(false)
    // corepack's switch and the launcher's proxy, which goes nowhere, hold in the install too
    expect(await wrote('network')).toBe('0 http://127.0.0.1:9')
  },
  60_000,
)

test("the real engine runs a repo's own tsc, and it finds no token in any process", async () => {
  const items = ['code-quality/gitignore', 'code-quality/typecheck']
  const { sees, results } = await runOn(
    {
      'package.json': JSON.stringify({ name: 'app', version: '1.0.0', devDependencies: { typescript: 'file:tsc' } }),
      'package-lock.json': JSON.stringify({
        name: 'app',
        version: '1.0.0',
        lockfileVersion: 3,
        requires: true,
        packages: {
          '': { name: 'app', version: '1.0.0', devDependencies: { typescript: 'file:tsc' } },
          'node_modules/typescript': { resolved: 'tsc', link: true },
          tsc: { name: 'typescript', version: '5.9.0', dev: true, bin: { tsc: 'tsc.sh' } },
        },
      }),
      'tsc/package.json': JSON.stringify({ name: 'typescript', version: '5.9.0', bin: { tsc: 'tsc.sh' } }),
      'tsc/tsc.sh': '#!/bin/sh\nLOOK tsc\nexit 0\n',
      'tsconfig.json': '{ "compilerOptions": { "strict": true } }',
      'src/a.ts': 'export const a = 1\n',
    },
    { githubToken: fake(), packagesToken: fake() },
    items,
  )
  expect(results.map(result => result.item)).toEqual(items)
  // it did run, and found nothing
  expect(await sees('tsc')).toBe(false)
}, 60_000)
