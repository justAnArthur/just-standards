import { beforeAll, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp } from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseDiff } from './diff.ts'
import { DESCRIPTION, type PullRequest } from './prompts.ts'
import { ground, merge } from './review.ts'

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

  test('samples are merged by class and place, and each sample counts once', () => {
    const a = { class: 'S2', file: 'x.ts', quote: 'q', why: 'w', fix: 'f', line: 10 }
    const merged = merge([
      [a, { ...a, line: 11 }],
      [
        { ...a, line: 12 },
        { ...a, class: 'S3' },
      ],
      [{ ...a, line: 40 }],
    ])
    expect(merged.map(m => [m.class, m.line, m.seen])).toEqual([
      ['S2', 10, 2],
      ['S3', 10, 1],
      ['S2', 40, 1],
    ])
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
    const claude = join(dir, 'claude')
    await Bun.write(claude, `#!/bin/sh\nif grep -q "try to disprove" ; then cat "${dir}/refuter.json"; else cat "${dir}/finder.json"; fi\n`)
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
    expect(out.stdout).toContain('found 2×')
    expect(out.stdout).toContain('$0.90')
  })

  test('a refuted finding passes, and is listed as refuted', async () => {
    await answer({ findings: [fallback] }, { verdicts: [{ id: 'F1', verdict: 'refuted', reason: 'the proxy sets SERVER_URL' }] })
    const out = cli('review-pr', 'acme/site', '7')
    expect(out.code).toBe(0)
    expect(out.stdout).toContain('No shortcut found.')
    expect(out.stdout).toContain('F1 S2 lib/mail.ts:2: the proxy sets SERVER_URL')
  })

  test('junk: a claim the refuter skipped is for a person, never a pass, and a non-blocking class does not fail', async () => {
    await answer(
      { findings: [fallback, { ...fallback, class: 'S11', why: 'no test' }] },
      { verdicts: [{ id: 'F2', verdict: 'stands', reason: 'no test reaches it' }] },
    )
    const out = cli('review-pr', 'acme/site', '7')
    expect(out.code).toBe(0)
    expect(out.stdout).toContain('1 shortcut; 1 for a person to settle')
    expect(out.stdout).toContain('Unsettled: the refuter gave no verdict')
  })

  test('junk: an invented quote never reaches the refuter', async () => {
    await answer({ findings: [{ ...fallback, quote: 'process.env.SECRET ?? ""' }] }, { verdicts: [] })
    const out = cli('review-pr', 'acme/site', '7')
    expect(out.code).toBe(0)
    expect(out.stdout).toContain('Dropped before review (2)')
    expect(out.stdout).toContain("S2 lib/mail.ts: the quote is not in lib/mail.ts's diff")
  })

  test('--post comments the review on the PR', async () => {
    await answer({ findings: [] }, { verdicts: [] })
    const out = cli('review-pr', 'acme/site', '7', '--post')
    expect(out.code).toBe(0)
    expect(await Bun.file(join(dir, 'gh.log')).text()).toContain('pr comment 7 --repo acme/site')
    expect(await Bun.file(join(dir, 'comment.md')).text()).toContain('## Shortcut review: No shortcut found.')
  })

  test('a judge that fails is an error, never a clean review', async () => {
    await Bun.write(join(dir, 'finder.json'), JSON.stringify({ is_error: true, result: 'overloaded' }))
    const out = cli('review-pr', 'acme/site', '7')
    expect(out.code).toBe(1)
    expect(out.stderr).toContain('a finder failed')
  })
})
