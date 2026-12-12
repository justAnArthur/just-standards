import type { Context } from '../../core/checks/index.ts'
import type { Outcome } from '../../core/workspace/index.ts'
import { type Checkout, closing, type Finding, type NextApp, perApp } from './next.ts'

export { grep, lines, listed, source, withoutComments } from './next.ts'
export type { Checkout, Finding }

/** A Next app that depends on payload: the host of a Payload site. */
export interface PayloadApp extends NextApp {
  /** dependencies and devDependencies of its package.json */
  deps: Record<string, string>
  /** its payload.config.*, when tracked */
  config?: { path: string; text: string }
  /** where its code lives: `src/` when it has one, else the app root */
  src: string
}

const at = (app: NextApp, path: string) => (app.root ? `${app.root}/${path}` : path)

/** Runs `each` on every Payload host app of the checkout; Next apps without payload pass as not applying. */
export function perPayloadApp(ctx: Context, each: (app: PayloadApp, co: Checkout) => Promise<Finding>, options?: { remote?: boolean }): Promise<Outcome> {
  return perApp(
    ctx,
    async (app, co) => {
      let manifest: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } = {}
      try {
        manifest = JSON.parse((await co.read(at(app, 'package.json'))) ?? '{}')
      } catch {
        // an unreadable package.json has no dependencies, so the app is not a Payload app
      }
      const deps = { ...manifest.devDependencies, ...manifest.dependencies }
      if (!deps.payload) return { pass: 'not a Payload app' }
      const configPath = app.files.find(path => /(^|\/)(src\/)?payload\.config\.(ts|mts|js|mjs)$/.test(path.slice(app.root ? app.root.length + 1 : 0)))
      const text = configPath ? await co.read(configPath) : undefined
      const src = app.files.some(path => path.startsWith(at(app, 'src/'))) ? at(app, 'src') : app.root
      return each({ ...app, deps, config: configPath && text !== undefined ? { path: configPath, text } : undefined, src }, co)
    },
    options,
  )
}

/** The app's own code: TypeScript and JavaScript sources outside generated and test files. */
export const codeOf = (app: PayloadApp) =>
  app.files.filter(
    path =>
      /\.(tsx?|jsx?|mjs)$/.test(path) &&
      !/(\.(test|spec|stories)\.|\.d\.ts$|(^|\/)(__tests__|tests?|e2e|public|migrations|node_modules)\/|payload-types\.ts$|importMap\.js$)/.test(path),
  )

/** One Payload app's finding, or that the item doesn't apply to it (no upload collection, no redirects to serve). */
export type Applies = Finding | { na: string }

/**
 * `perPayloadApp`, where an app may also not apply: the outcome is `na` when no Payload app applies (or there is
 * none), never a pass because the thing checked is absent.
 */
export async function perPayloadAppOrNa(ctx: Context, each: (app: PayloadApp, co: Checkout) => Promise<Applies>): Promise<Outcome> {
  const skipped: string[] = []
  let apps = 0
  const outcome = await perPayloadApp(ctx, async (app, co) => {
    apps++
    const found = await each(app, co)
    if (!('na' in found)) return found
    skipped.push(app.root ? `${app.root}: ${found.na}` : found.na)
    return { pass: `not applicable: ${found.na}` }
  })
  if (outcome.state === 'pass' && skipped.length === apps) return { state: 'na', evidence: skipped.join('; ') || 'no Payload app' }
  return outcome
}

/** The `{…}` argument of each call to `name(` in `code` (comments out), with where it starts. */
export function callArgs(code: string, name: RegExp) {
  const found: { index: number; block: string }[] = []
  for (const match of code.matchAll(new RegExp(`\\b(${name.source})\\s*\\(\\s*\\{`, 'g'))) {
    const open = match.index + match[0].length - 1
    const end = closing(code, open)
    found.push({ index: match.index, block: code.slice(open, end < 0 ? code.length : end + 1) })
  }
  return found
}
