import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface Verdict {
  state: 'pass' | 'fail'
  evidence: string
  quote: string
}

/**
 * For tests: a stand-in for `claude -p` that answers without a model, so a test reaches the AI judge's verdict. Each
 * answer is given when its `when` (plain text, no quotes) is in the prompt; the last one otherwise. It is pointed to by
 * STANDARDS_CLAUDE_BIN until `done()`. Copied in each pack that judges with AI, until the SDK's testing helpers carry one.
 */
export async function fakeJudge(...answers: (Verdict & { when?: string })[]) {
  const dir = await mkdtemp(join(tmpdir(), 'judge-'))
  const bin = join(dir, 'claude')
  const json = ({ when: _, ...verdict }: Verdict & { when?: string }) =>
    JSON.stringify({ is_error: false, result: '', structured_output: { ...verdict, source: '' }, total_cost_usd: 0 })
  const cases = answers.map(
    (answer, i) => `  ${i === answers.length - 1 || !answer.when ? '*' : `*"${answer.when}"*`}) cat <<'JSON'\n${json(answer)}\nJSON\n  ;;`,
  )
  await Bun.write(bin, `#!/bin/sh\nprompt=$(cat)\ncase "$prompt" in\n${cases.join('\n')}\nesac\n`)
  await chmod(bin, 0o755)
  const before = process.env.STANDARDS_CLAUDE_BIN
  process.env.STANDARDS_CLAUDE_BIN = bin
  return {
    async done() {
      if (before === undefined) delete process.env.STANDARDS_CLAUDE_BIN
      else process.env.STANDARDS_CLAUDE_BIN = before
      await rm(dir, { recursive: true, force: true })
    },
  }
}
