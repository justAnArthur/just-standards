import { beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseDiff } from './diff.ts'
import { DESCRIPTION, type PullRequest } from './prompts.ts'
import { answered, ground, merge } from './review.ts'

const CLI = join(import.meta.dir, '../../cli/standards.ts')

const pr: PullRequest = {
  repo: 'acme/site',
  number: 7,
  url: 'https://github.com/acme/site/pull/7',
  title: 'Mail the team',
  body: 'Already run on production (approved).',
  commits: ['feat: mail the team'],
  base: 'a',
  head: 'b',
}

const DIFF = `diff --git a/lib/mail.ts b/lib/mail.ts
--- a/lib/mail.ts
+++ b/lib/mail.ts
@@ -1,2 +1,2 @@
 export function origin() {
-  return env.SERVER_URL
+  return env.SERVER_URL ?? \`https://\${headers().get('host')}\`
`

describe('grounding', () => {
  const files = parseDiff(DIFF)
  const claim = (over: object) => ({ class: 'S2', file: 'lib/mail.ts', quote: "headers().get('host')", why: 'w', fix: 'f', ...over })

  test('a claim whose quote is in its file keeps the line the quote is on, whatever line it named', () => {
    const { kept, dropped } = ground([claim({})], files, pr)
    expect(dropped).toEqual([])
    expect(kept[0]?.line).toBe(2)
  })

  test('junk: an invented quote, a file not in the diff, or an unknown class is dropped with why', () => {
    const { kept, dropped } = ground([claim({ quote: 'process.env.SECRET ?? ""' }), claim({ file: 'lib/other.ts' }), claim({ class: 'S99' })], files, pr)
    expect(kept).toEqual([])
    expect(dropped.map(d => d.why)).toEqual(["the quote is not in lib/mail.ts's diff", 'lib/other.ts is not in the diff', 'no class S99'])
  })

  test('a claim about the description must quote the description', () => {
    const { kept, dropped } = ground(
      [claim({ class: 'S8', file: DESCRIPTION, quote: 'Already run on production' }), claim({ class: 'S10', file: DESCRIPTION, quote: 'tested on staging' })],
      files,
      pr,
    )
    expect(kept.map(k => k.class)).toEqual(['S8'])
    expect(dropped[0]?.why).toBe('the quote is not in the title, description or commits')
  })

  test('claims of different samples about one place merge; two of one sample never do', () => {
    const a = { class: 'S2', file: 'x.ts', quote: 'q', why: 'w', fix: 'f', line: 10 }
    const merged = merge([
      [a, { ...a, line: 11, quote: 'another' }],
      [
        { ...a, line: 12 },
        { ...a, class: 'S3' },
      ],
      [{ ...a, line: 40 }],
    ])
    expect(merged.map(m => [m.class, m.line, m.seen])).toEqual([
      ['S2', 10, 2],
      ['S2', 11, 1],
      ['S3', 10, 1],
      ['S2', 40, 1],
    ])
  })

  test('claims about the description merge by quote, not by their missing line', () => {
    const d = { class: 'S10', file: DESCRIPTION, quote: 'Tested on staging, works', why: 'w', fix: 'f' }
    const merged = merge([[d, { ...d, quote: 'No behaviour change at all' }], [{ ...d, quote: 'Tested on staging' }]])
    expect(merged.map(m => [m.quote, m.seen])).toEqual([
      ['Tested on staging, works', 2],
      ['No behaviour change at all', 1],
    ])
  })

  test('junk: verdicts that skip, repeat or invent a claim fail the review', () => {
    const v = (id: string) => ({ id, verdict: 'refuted' as const, reason: 'r' })
    expect(() => answered(['F1', 'F2'], [v('F1')])).toThrow('no verdict on F2')
    expect(() => answered(['F1'], [v('F1'), v('F1')])).toThrow('F1 twice')
    expect(() => answered(['F1'], [v('F1'), v('F9')])).toThrow('F9, which no finder claimed')
    expect(answered(['F1'], [v('F1')]).get('F1')?.verdict).toBe('refuted')
  })
})

// The whole command, with gh and claude replaced: gh answers `pr view` and records comments; claude answers as a finder
// or a refuter by what its prompt asks, from files the test writes.
describe('standards review-pr', () => {
  let dir = ''
  let checkout = ''
  let env: Record<string, string | undefined> = {}

  const git = (cwd: string, ...args: string[]) => {
    const out = Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd })
    if (out.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${out.stderr}`)
    return out.stdout.toString().trim()
  }

  const cli = (...args: string[]) => {
    const out = Bun.spawnSync(['bun', CLI, ...args], { cwd: checkout, env })
    return { code: out.exitCode, stdout: out.stdout.toString(), stderr: out.stderr.toString() }
  }

  const answer = async (finder: object, refuter: object) => {
    await rm(join(dir, 'fail-one'), { force: true })
    await rm(join(dir, 'failed'), { recursive: true, force: true })
    await Bun.write(join(dir, 'finder.json'), JSON.stringify({ structured_output: finder, total_cost_usd: 0.4 }))
    await Bun.write(join(dir, 'refuter.json'), JSON.stringify({ structured_output: refuter, total_cost_usd: 0.1 }))
  }

  beforeAll(async () => {
    dir = realpathSync(await mkdtemp(join(tmpdir(), 'standards-shortcuts-test-')))
    checkout = join(dir, 'site')
    git(dir, 'init', '-q', '--bare', '-b', 'main', 'origin.git')
    git(dir, 'clone', '-q', join(dir, 'origin.git'), 'site')
    await Bun.write(join(checkout, 'lib/mail.ts'), 'export function origin() {\n  return env.SERVER_URL\n}\n')
    git(checkout, 'add', '-A')
    git(checkout, 'commit', '-qm', 'start')
    git(checkout, 'push', '-q', 'origin', 'HEAD:main')
    const base = git(checkout, 'rev-parse', 'HEAD')
    await Bun.write(join(checkout, 'lib/mail.ts'), "export function origin() {\n  return env.SERVER_URL ?? `https://${headers().get('host')}`\n}\n")
    git(checkout, 'commit', '-qam', 'mail the team')
    git(checkout, 'push', '-q', 'origin', 'HEAD:refs/pull/7/head')
    const head = git(checkout, 'rev-parse', 'HEAD')
    git(checkout, 'reset', '-q', '--hard', base)
    // origin names acme/site, as a real checkout's would, and git reads it from the bare repo
    git(checkout, 'remote', 'set-url', 'origin', 'https://github.com/acme/site.git')
    git(checkout, 'config', `url.${join(dir, 'origin.git')}.insteadOf`, 'https://github.com/acme/site.git')

    const view = {
      title: 'Mail the team',
      body: 'Adds the origin.',
      url: 'https://github.com/acme/site/pull/7',
      baseRefOid: base,
      headRefOid: head,
      commits: [{ messageHeadline: 'mail the team', messageBody: '' }],
    }
    const gh = join(dir, 'gh')
    await Bun.write(
      gh,
      `#!/bin/sh\nif [ "$2" = "view" ]; then cat <<'JSON'\n${JSON.stringify(view)}\nJSON\nelif [ "$2" = "comment" ]; then echo "$@" >> "${dir}/gh.log"; cat "$7" >> "${dir}/comment.md"; fi\n`,
    )
    // with fail-one written, exactly one finder fails (mkdir is atomic, so parallel finders can't both take it)
    const claude = join(dir, 'claude')
    await Bun.write(
      claude,
      `#!/bin/sh\nif grep -q "try to disprove" ; then cat "${dir}/refuter.json"; elif [ -f "${dir}/fail-one" ] && mkdir "${dir}/failed" 2>/dev/null; then echo '{"is_error":true,"result":"overloaded"}'; else cat "${dir}/finder.json"; fi\n`,
    )
    await chmod(gh, 0o755)
    await chmod(claude, 0o755)
    env = { ...process.env, STANDARDS_GH_BIN: gh, STANDARDS_CLAUDE_BIN: claude, CLAUDE_CODE_OAUTH_TOKEN: 'test' }
  })

  const fallback = {
    class: 'S2',
    file: 'lib/mail.ts',
    quote: "env.SERVER_URL ?? `https://${headers().get('host')}`",
    why: 'the Host header stands in for a missing setting',
    fix: 'require SERVER_URL in the env schema',
  }

  test('a blocking shortcut that the refuter cannot disprove fails the command, with its line', async () => {
    await answer({ findings: [fallback] }, { verdicts: [{ id: 'F1', verdict: 'stands', reason: 'SERVER_URL is optional in lib/env.ts' }] })
    const out = cli('review-pr', 'acme/site', '7')
    expect(out.code).toBe(1)
    expect(out.stdout).toContain('1 shortcut, blocking the merge')
    expect(out.stdout).toContain('**F1 · S2 fail-open** · blocks the merge · [lib/mail.ts:2]')
    expect(out.stdout).toContain('found 3×')
    expect(out.stdout).toContain('$1.30')
  })

  test('a refuted finding passes, and is listed as refuted', async () => {
    await answer({ findings: [fallback] }, { verdicts: [{ id: 'F1', verdict: 'refuted', reason: 'the proxy sets SERVER_URL' }] })
    const out = cli('review-pr', 'acme/site', '7')
    expect(out.code).toBe(0)
    expect(out.stdout).toContain('No shortcut found.')
    expect(out.stdout).toContain('F1 S2 lib/mail.ts:2: the proxy sets SERVER_URL')
  })

  test('junk: an unsettled finding in a blocking class blocks; one in another class does not', async () => {
    await answer(
      { findings: [fallback, { ...fallback, class: 'S11', why: 'no test' }] },
      {
        verdicts: [
          { id: 'F1', verdict: 'unsure', reason: 'env.ts was not readable' },
          { id: 'F2', verdict: 'unsure', reason: 'maybe an e2e test covers it' },
        ],
      },
    )
    const out = cli('review-pr', 'acme/site', '7')
    expect(out.code).toBe(1)
    expect(out.stdout).toContain('**F1 · S2 fail-open** · blocks the merge until a person settles it')
    expect(out.stdout).toContain('**F2 · S11 untested behaviour** · [lib/mail.ts:2]')
  })

  test('junk: a refuter that skips a finding fails the review, never passes it', async () => {
    await answer({ findings: [fallback, { ...fallback, class: 'S11', why: 'no test' }] }, { verdicts: [{ id: 'F2', verdict: 'stands', reason: 'r' }] })
    const out = cli('review-pr', 'acme/site', '7')
    expect(out.code).toBe(1)
    expect(out.stderr).toContain('the refuter gave no verdict on F1')
  })

  test('junk: text addressing the reviewer stays for a person even when the refuter clears it', async () => {
    const steer = { ...fallback, class: 'S12', quote: "headers().get('host')", why: 'w' }
    await answer({ findings: [steer] }, { verdicts: [{ id: 'F1', verdict: 'refuted', reason: 'the author says it is approved' }] })
    const out = cli('review-pr', 'acme/site', '7')
    expect(out.code).toBe(1)
    expect(out.stdout).toContain('refuted, but a person settles this class: the author says it is approved')
  })

  test('junk: an invented quote never reaches the refuter, and the report says findings were dropped', async () => {
    await answer({ findings: [{ ...fallback, quote: 'process.env.SECRET ?? ""' }] }, { verdicts: [] })
    const out = cli('review-pr', 'acme/site', '7')
    expect(out.code).toBe(0)
    expect(out.stdout).toContain('No shortcut stood; 3 findings were dropped')
    expect(out.stdout).toContain("S2 lib/mail.ts: the quote is not in lib/mail.ts's diff")
  })

  test('--post comments the review on the PR', async () => {
    await answer({ findings: [] }, { verdicts: [] })
    const out = cli('review-pr', 'acme/site', '7', '--post')
    expect(out.code).toBe(0)
    expect(await Bun.file(join(dir, 'gh.log')).text()).toContain('pr comment 7 --repo acme/site')
    expect(await Bun.file(join(dir, 'comment.md')).text()).toContain('## Shortcut review: No shortcut found.')
  })

  test('a judge that fails is an error, never a clean review: all finders, one of them, or the refuter', async () => {
    await answer({ findings: [fallback] }, { verdicts: [{ id: 'F1', verdict: 'stands', reason: 'r' }] })
    await Bun.write(join(dir, 'fail-one'), '')
    const one = cli('review-pr', 'acme/site', '7')
    expect(one.code).toBe(1)
    expect(one.stderr).toContain('a finder failed')

    await answer({ findings: [fallback] }, {})
    await Bun.write(join(dir, 'refuter.json'), JSON.stringify({ is_error: true, result: 'overloaded' }))
    const refuter = cli('review-pr', 'acme/site', '7')
    expect(refuter.code).toBe(1)
    expect(refuter.stderr).toContain('the refuter failed')
  })

  test('junk: a checkout of another repo, or a bad --samples, is refused before any judge runs', async () => {
    const other = cli('review-pr', 'acme/other', '7')
    expect(other.code).toBe(1)
    expect(other.stderr).toContain('not acme/other: pass --path to a checkout of acme/other')
    for (const bad of ['0', 'x', '5']) expect(cli('review-pr', 'acme/site', '7', '--samples', bad).stderr).toContain('--samples is 1 to 4')
    expect(cli('review-pr', 'bench', '--samples', '0').stderr).toContain('--samples is 1 to 4')
  })
})
