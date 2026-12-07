import type { Context, Outcome } from 'just-standards/sdk'
import { isRepoRun, repoRun } from '../../repo-run.ts'

/** The repo's own linter config forbids `any` and an empty catch at error, tsc forbids implicit `any`, and no file opts out. */
export default async function lintRules(ctx: Context): Promise<Outcome> {
  const ran = await repoRun(ctx)
  return isRepoRun(ran) ? ran.rules : ran
}
