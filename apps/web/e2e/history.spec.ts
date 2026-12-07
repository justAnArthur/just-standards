import { expect, type Page, test } from '@playwright/test'
import { expectAccessible, shoot, signIn } from './helpers.ts'

// The local build runs checks with the fake executor (made-up results, the same every time).
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub and the fake executor')

const step = (page: Page, title: RegExp) => page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) })
const section = (page: Page, name: string) => page.getByRole('region', { name })

/** A business with one repo and its site on the Brand and SEO packs, set up but not checked. */
async function setUpBusiness(page: Page, org: string) {
  await page.goto('/onboarding/repos')
  const picker = page.getByRole('region', { name: `@${org}` })
  await picker.getByRole('checkbox', { name: `${org}/${org}-www` }).click()
  await picker.getByRole('button', { name: 'Save and continue' }).click()
  const standards = step(page, /Pick standards/)
  await standards.getByRole('checkbox', { name: 'Every pack' }).click()
  await standards.getByRole('checkbox', { name: 'Brand', exact: true }).click()
  await standards.getByRole('checkbox', { name: 'SEO', exact: true }).click()
  await standards.getByRole('button', { name: 'Save and continue' }).click()
  const details = step(page, /Assets: websites and standards/)
  await details.getByRole('button', { name: `${org}.sk` }).click()
  await details.getByRole('button', { name: 'Add website' }).click()
  await expect(details.getByRole('list', { name: `Websites of ${org}-www` })).toBeVisible()
  await details.getByRole('button', { name: 'Continue' }).click()
  await expect(step(page, /First run/).getByRole('button', { name: 'Run checks' })).toBeVisible()
  return new URL(page.url()).pathname
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const)
  test(`the history of a business, run by run, on ${viewport.name}`, async ({ page, baseURL }, info) => {
    test.setTimeout(90_000)
    const org = `history${viewport.name}`
    await page.setViewportSize(viewport)
    await signIn(page, baseURL, info, `${org}-owner`, `gho_${org}`)
    const grid = await setUpBusiness(page, org)

    // Before any run: an empty state that leads to the grid.
    await page.goto(`${grid}/history`)
    await expect(page.getByText('No history yet')).toBeVisible()
    await expect(page.getByRole('link', { name: 'History', exact: true })).toHaveAttribute('aria-current', 'page')
    await expectAccessible(page)
    await shoot(page, 'history-1-empty')
    await page.getByRole('link', { name: 'Open the grid' }).click()
    await expect(page).toHaveURL(new RegExp(`${grid}$`))

    // One run: a rate, no trend yet.
    await step(page, /First run/)
      .getByRole('button', { name: 'Run checks' })
      .click()
    await expect(page.getByTestId('run-status')).toContainText('Checked', { timeout: 30_000 })
    await page.getByRole('link', { name: 'History', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Pass rate', level: 2 })).toBeVisible()
    await expect(page.getByTestId('pass-rate-change')).toHaveText('First run: no trend yet')
    await expect(page.getByText('One run so far')).toBeVisible()
    await shoot(page, 'history-2-one-run')

    // A second run: the trend, per asset too. The fake executor gives the same results, so nothing changed.
    await page.getByRole('link', { name: 'Grid', exact: true }).click()
    await page.getByRole('button', { name: 'Run checks' }).click()
    await expect(page.getByRole('button', { name: 'Run checks' })).toBeEnabled({ timeout: 30_000 })
    await expect(page.getByTestId('run-status')).toContainText('Checked')
    await page.getByRole('link', { name: 'History', exact: true }).click()

    const sections = ['Pass rate', 'By asset', 'Failing longest', 'Recent changes']
    await expect(page.getByRole('heading', { name: 'Recent changes', level: 2 })).toBeVisible()
    const headings = await page.getByRole('heading', { level: 2 }).allTextContents()
    expect(headings.filter(text => sections.includes(text))).toEqual(sections)
    await expect(page.getByTestId('pass-rate-change')).toHaveText('No change since the previous run')
    await expect(section(page, 'Pass rate').getByRole('img', { name: /^Pass rate over the last 2 runs, oldest first: \d+%, \d+%$/ })).toBeVisible()
    await expect(section(page, 'Pass rate').getByRole('meter')).toBeVisible()

    const byAsset = section(page, 'By asset').getByRole('table')
    await expect(byAsset.getByRole('img', { name: /pass rate over the last 2 runs, oldest first/ }).first()).toBeVisible()

    await expect(section(page, 'Recent changes')).toContainText('No regressions or fixes')

    // Failing longest: each row opens its cell's pane on the grid.
    const failing = page.getByRole('list', { name: 'Failing longest' })
    const first = failing.getByRole('link').first()
    await expect(first).toContainText(/Failing for less than a day, since \w{3} \d+, \d{4} · 2 fails in a row/)
    await expectAccessible(page)
    await shoot(page, 'history-3-two-runs')

    await first.click()
    await expect(page).toHaveURL(/\/b\/[^/?]+\?cell=/)
    const pane = page.getByRole('dialog')
    await expect(pane.getByRole('heading', { name: 'History' })).toBeVisible()
    await expect(pane).toContainText('Fail')
    await shoot(page, 'history-4-cell')
  })
