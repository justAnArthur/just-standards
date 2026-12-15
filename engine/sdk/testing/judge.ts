// For tests of AI-judged items: a stand-in for `claude -p` that answers without a model, so a test reaches the judge's
// verdict and what the check makes of it.
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setEnv } from '../../core/env/index.ts'
import { CLOSED_SINCE } from '../../core/judge/index.ts'

export interface FakeVerdict {
  state: 'pass' | 'fail' | "couldn't check"
  evidence: string
  /** words from the page the verdict rests on: a pass must quote what the page says */
  quote: string
  /** the checkout's file the quote is from, when it isn't a page */
  source?: string
  /** what the call is reported to have cost (USD); 0 by default */
  cost_usd?: number
  /** given when this text (plain, no quotes) is in the prompt; the last answer is given otherwise */
  when?: string
}

/**
 * Points STANDARDS_CLAUDE_BIN at a stand-in judge until `done()`: it answers the first verdict whose `when` is in the
 * prompt, else the last one, and records the prompt it was given (`prompt()`). The item judged must declare
 * `cost: model`, as on a real run: give `site(...).ctx(path, { cost: 'model' })`.
 */
export async function fakeJudge(...answers: FakeVerdict[]) {
  if (answers.length === 0) throw new Error('fakeJudge needs at least one answer')
  const dir = await mkdtemp(join(tmpdir(), 'judge-'))
  const bin = join(dir, 'claude')
  const json = ({ when: _, cost_usd = 0, source = '', ...verdict }: FakeVerdict) =>
    JSON.stringify({ is_error: false, result: '', structured_output: { ...verdict, source }, total_cost_usd: cost_usd })
  const cases = answers.map(
    (answer, i) =>
      `  ${i === answers.length - 1 || !answer.when ? '*' : `*"${answer.when.replace(/["\\$`]/g, '\\$&')}"*`}) cat <<'JSON'\n${json(answer)}\nJSON\n  ;;`,
  )
  await Bun.write(
    bin,
    `#!/bin/sh\nif [ "$1" = --version ]; then echo '${CLOSED_SINCE} (Claude Code)'; exit; fi\nprompt=$(cat)\nprintf '%s' "$prompt" > "${dir}/prompt.txt"\ncase "$prompt" in\n${cases.join('\n')}\nesac\n`,
  )
  await chmod(bin, 0o755)
  const restore = setEnv({ STANDARDS_CLAUDE_BIN: bin })
  return {
    /** The prompt the judge was given last. */
    prompt: () => Bun.file(join(dir, 'prompt.txt')).text(),
    async done() {
      restore()
      await rm(dir, { recursive: true, force: true })
    },
  }
}
