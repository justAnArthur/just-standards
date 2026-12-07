import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context, Outcome } from 'just-standards/sdk'
import { checkout, isOutcome } from 'just-standards/sdk/checkout'
import { exec, listed } from 'just-standards/sdk/exec'
import { binary, isOwnSource } from '../../sources.ts'

/** The share of duplicated lines that still passes. */
export const THRESHOLD = 5
const SHOWN = 3
const ROOTS = ['src', 'app', 'apps', 'packages', 'lib', 'components']

interface Clone {
  lines: number
  firstFile: { name: string; start: number; end: number }
  secondFile: { name: string; start: number; end: number }
}
interface Report {
  duplicates: Clone[]
  statistics: { total: { percentage: number; duplicatedLines: number; lines: number; clones: number; sources: number } }
}

/** The jscpd bunx runs when neither the checkout nor PATH has one: pinned, so a fetch is always the same code. */
export const JSCPD = 'jscpd@5.4.3'

/** How jscpd runs here: the checkout's own, one on PATH, else the pinned version through bunx (which may fetch it). */
export const jscpdCommand = (dir: string) => {
  const bin = binary('jscpd', dir, dir)
  return bin ? [bin] : ['bunx', JSCPD]
}

/** `src/a.ts:10-34 ≈ src/b.ts:3-27 (24 lines)` */
export const describe = (clone: Clone) =>
  `${clone.firstFile.name}:${clone.firstFile.start}-${clone.firstFile.end} ≈ ${clone.secondFile.name}:${clone.secondFile.start}-${clone.secondFile.end} (${clone.lines} lines)`

/** Duplicated code under the threshold, by jscpd over the tracked source in src/, app/, apps/, packages/, lib/, components/. */
export default async function duplication(ctx: Context): Promise<Outcome> {
  const co = await checkout(ctx)
  if (isOutcome(co)) return co
  if (!co.local) return { state: 'error', evidence: `jscpd reads a local checkout: give asset ${ctx.asset.id} a path` }
  const sources = co.files.filter(isOwnSource)
  const rooted = sources.filter(path => ROOTS.includes(path.split('/')[0] as string))
  const files = rooted.length ? rooted : sources
  if (files.length === 0) return { state: 'na', evidence: `${co.where} has no JavaScript or TypeScript source` }

  // Only tracked source is read: a copy of it, so build output, node_modules and fixtures never count.
  const dir = await mkdtemp(join(tmpdir(), 'standards-jscpd-'))
  try {
    const copy = join(dir, 'src')
    for (const path of files) await Bun.write(join(copy, path), Bun.file(join(co.where, path)))
    const out = join(dir, 'out')
    const command = jscpdCommand(co.where)
    const ran = await exec(
      [
        ...command,
        '--silent',
        '--reporters',
        'json',
        '--output',
        out,
        '--min-lines',
        '10',
        '--min-tokens',
        '70',
        '--format',
        'typescript,javascript,tsx,jsx',
        copy,
      ],
      { cwd: dir, timeoutMs: 5 * 60_000 },
    )
    const report = Bun.file(join(out, 'jscpd-report.json'))
    if (ran.timedOut) return { state: 'error', evidence: `jscpd didn't finish within 5 minutes on ${co.where}` }
    if (!(await report.exists())) {
      const why = (ran.stderr || ran.stdout).trim().split('\n').at(-1)?.slice(0, 160) || `exited ${ran.code}`
      return { state: 'error', evidence: `jscpd couldn't run (\`${command.join(' ')}\`: ${why}); install it (bun add -d jscpd), nothing was measured` }
    }
    const { duplicates, statistics } = (await report.json()) as Report
    const total = statistics.total
    const percent = Math.round(total.percentage * 10) / 10
    const clones = duplicates
      .sort((a, b) => b.lines - a.lines)
      .map(clone =>
        describe({
          ...clone,
          firstFile: { ...clone.firstFile, name: clone.firstFile.name.replace(`${copy}/`, '') },
          secondFile: { ...clone.secondFile, name: clone.secondFile.name.replace(`${copy}/`, '') },
        }),
      )
    const what = `${total.duplicatedLines} of ${total.lines} lines (${percent}%) in ${total.clones} clones across ${files.length} source files`
    if (total.percentage > THRESHOLD) return { state: 'fail', evidence: `${what} are duplicated, over ${THRESHOLD}%; the largest: ${listed(clones, SHOWN)}` }
    return { state: 'pass', evidence: `${what} are duplicated, within ${THRESHOLD}%${clones.length ? `; the largest: ${listed(clones, 1)}` : ''}` }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
