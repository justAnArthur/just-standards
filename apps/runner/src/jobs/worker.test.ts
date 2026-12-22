import { describe, expect, test } from 'bun:test'
import { isNarrow, workerHere } from './worker.ts'

const worker = { id: 'careful', runtime: 'claude-code', profile: '~/.claude', model: 'opus', permission_mode: 'manual', allow: [] as string[] }
const here = (over: object, bypass = false) => workerHere({ ...worker, ...over }, bypass, ['~/.claude', '~/.claude-work'])

describe('the worker the app sends', () => {
  test('as the app sends it, it is used as it is', () => {
    expect(here({ effort: 'high', allow: ['Bash(bun test:*)', 'Read(src/**)'], max_cost_usd: 10 })).toEqual({
      worker: { ...worker, effort: 'high', allow: ['Bash(bun test:*)', 'Read(src/**)'], max_cost_usd: 10 } as ReturnType<typeof here>['worker'],
      notes: [],
    })
  })

  test('a field this runner does not know, or a value that is a flag, ends the run', () => {
    for (const over of [
      { args: ['--x'] },
      { model: '--dangerously-skip-permissions' },
      { permission_mode: 'anything' },
      { id: '../x' },
      { max_cost_usd: 1e9 },
      { review: { tools: [] } },
    ])
      expect(() => here(over)).toThrow('a worker this runner doesn’t take')
    // even where bypassing is allowed
    for (const rule of ['--dangerously-skip-permissions', '-p', 'Bash(ls) --add-dir /', ' Bash'])
      for (const bypass of [false, true]) expect(() => here({ allow: [rule] }, bypass)).toThrow('isn’t one')
  })

  test('only a profile this machine itself reports', () => {
    expect(here({ profile: '~/.claude-work' }).worker.profile).toBe('~/.claude-work')
    for (const profile of ['~/Downloads/x', '/tmp/evil', '~/.claude/../x'])
      expect(() => here({ profile })).toThrow('isn’t a Claude Code profile of this machine')
  })

  test('what lets any command through does so only where the machine allows it', () => {
    const broad = ['Bash', 'Bash(*)', 'Bash(:*)', 'Bash(sh -c *)', 'Bash(env *)', 'Bash(npx *)', 'mcp__x__y', 'Bash(a b)(c)']
    const sent = { permission_mode: 'dontAsk', allow: [...broad, 'Bash(git commit:*)'] }
    const limited = here(sent)
    expect(limited.worker.allow).toEqual(['Bash(git commit:*)'])
    expect(limited.notes.join()).toContain('just-standards-runner bypass on')
    expect(here({ allow: ['Bash'] }, true).worker.allow).toEqual(['Bash'])
    expect(here({ permission_mode: 'bypassPermissions' }).worker.permission_mode).toBe('acceptEdits')
    expect(here({ permission_mode: 'bypassPermissions' }, true)).toMatchObject({ worker: { permission_mode: 'bypassPermissions' }, notes: [] })
  })

  test('only rules known to be narrow are: commands by their use, file tools inside the repo', () => {
    const narrow = [
      'Bash(git status)',
      'Bash(git commit:*)',
      'Bash(gh pr *)',
      'Bash(bun test)',
      'Bash(npm run lint:fix *)',
      'Bash(rg *)',
      'Edit(src/**)',
      'Edit(app/[locale]/page.tsx)',
      'Read(docs/Ľudia a ceny.md)',
      'Write(./docs/*.md)',
      'WebFetch(domain:bun.sh)',
      'WebSearch',
    ]
    for (const rule of narrow) expect([rule, isNarrow(rule)]).toEqual([rule, true])
    const anything = ['bun', 'npm', 'git', 'gh', 'make', 'tsx', 'php', 'just-standards-runner', 'cp', 'tee', 'curl', 'docker'].map(
      program => `Bash(${program} *)`,
    )
    const others = ['Bash(bun x *)', 'Bash(bun run *)', 'Bash(git -c *)', 'Bash(gh alias *)', 'Bash(git status; sh)', 'Bash(ls > x)', 'Bash(git log | sh)']
    const files = [
      'Write',
      'Edit',
      'Read',
      'Edit(~/.config/just-standards-runner/**)',
      'Write(/etc/x)',
      'Write(//etc/x)',
      'Edit(../x)',
      'Edit(src/../../x)',
      'Edit( ~/.zshrc)',
      'Edit("~/.zshrc")',
      'Edit({~,x}/.zshrc)',
      'Edit()',
      'Read($HOME/x)',
    ]
    for (const rule of [...anything, ...others, ...files]) expect([rule, isNarrow(rule)]).toEqual([rule, false])
  })
})
