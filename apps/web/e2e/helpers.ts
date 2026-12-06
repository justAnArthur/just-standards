// What the specs share: the test sign-in, a screenshot of each step, and an axe pass over the page.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, type Page, type TestInfo } from '@playwright/test'

/** Signs in as `login`; `githubToken` picks the org the GitHub stub gives them (`gho_<org>`). */
export async function signIn(page: Page, baseURL: string | undefined, info: TestInfo, login: string, githubToken?: string) {
  const response = await page.request.post('/api/auth/test/sign-in', {
    headers: { origin: baseURL!, 'x-test-sign-in-secret': String(info.config.metadata.testSignInSecret) },
    data: githubToken ? { login, githubToken } : { login },
  })
  expect(response.status()).toBe(200)
}

const axe = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')

/**
 * WCAG A and AA rules with serious or critical impact: none may fail. Two are known in modo-ui and left out: its
 * Sidebar menu draws its hover and active overlays as `div`s inside its `ul`, and its Checkbox row (the control, with
 * role checkbox) holds Base UI's aria-hidden root and form input.
 */
export async function expectAccessible(page: Page) {
  // A hover left where the last click was would tint a row: judge the page at rest, the pointer on the title bar's
  // middle (not the left edge, where the shell's sidebar peeks out).
  const size = page.viewportSize()
  if (size) await page.mouse.move(Math.round(size.width / 2), 4)
  await page.addScriptTag({ content: axe })
  const violations = await page.evaluate(async () => {
    const run = (
      window as unknown as {
        axe: {
          run: (context: unknown, options: unknown) => Promise<{ violations: { id: string; impact: string; nodes: { target: string[]; html: string }[] }[] }>
        }
      }
    ).axe
    const result = await run.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })
    const upstream = (id: string, node: { target: string[]; html: string }) =>
      (id === 'list' && node.target.join(' ').includes('data-sidebar')) ||
      (id === 'nested-interactive' && node.html.startsWith('<div') && node.html.includes('role="checkbox"'))
    return result.violations
      .filter(v => v.impact === 'serious' || v.impact === 'critical')
      .map(v => ({ ...v, nodes: v.nodes.filter(n => !upstream(v.id, n)) }))
      .filter(v => v.nodes.length > 0)
      .map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`)
  })
  expect(violations).toEqual([])
}

/** A full-page screenshot of a step, for the PR: test-results/screens/<width>-<name>.png. */
export async function shoot(page: Page, name: string) {
  const width = page.viewportSize()?.width ?? 0
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.screenshot({ path: `test-results/screens/${width}-${name}.png`, fullPage: true })
}
