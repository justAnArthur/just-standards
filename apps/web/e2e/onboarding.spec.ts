import { expect, type Page, test } from '@playwright/test'
import { expectAccessible, shoot, signIn } from './helpers.ts'

// Runs against the local build with the GitHub stub (playwright.config.ts); a preview talks to the real GitHub.
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub and the fake executor')

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const

/** The step card titled `title`. */
const step = (page: Page, title: string | RegExp) => page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) })

for (const viewport of VIEWPORTS)
  test(`the whole onboarding, on ${viewport.name}`, async ({ page, baseURL }, info) => {
    const org = `${viewport.name}sk`
    await page.setViewportSize(viewport)

    // 1. Sign in: the journey ahead, muted.
    await page.goto('/')
    await expect(page.locator('[aria-current=step]')).toContainText('Sign in with GitHub')
    await expectAccessible(page)
    await shoot(page, '1-sign-in')
    await signIn(page, baseURL, info, `${viewport.name}-owner`, `gho_${org}`)

    // 2. Install the App: one call to action, and a way back once it's done.
    await page.goto('/dashboard')
    const install = step(page, /Install the GitHub App/)
    await expect(install).toHaveAttribute('aria-current', 'step')
    await expect(install.getByRole('link', { name: 'Install on GitHub' })).toHaveAttribute('href', /github\.com\/apps\/just-standards-test\/installations\/new/)
    await expectAccessible(page)
    await shoot(page, '2-install')

    // Back from GitHub before the installation reached us: the page waits for it.
    await page.goto('/onboarding/repos?installation_id=1&setup_action=install')
    await expect(page.getByRole('status')).toContainText('Waiting for GitHub')
    await shoot(page, '2-waiting')
    await page.goto('/onboarding/repos?setup_action=request')
    await expect(page.getByRole('status')).toContainText("organization's owners")

    // 3. Name the business and pick its repos.
    await page.goto(`/onboarding/repos?setup_action=install`)
    const picker = page.getByRole('region', { name: `@${org}` })
    await expect(picker.getByText('Private')).toBeVisible()
    await expect(picker.getByText('Archived')).toBeVisible()
    await expect(picker.getByText('0 of 3 picked')).toBeVisible()
    await expectAccessible(page)
    await shoot(page, '3-repos')
    await picker.getByRole('checkbox', { name: 'All repos' }).click()
    await expect(picker.getByText('3 of 3 picked')).toBeVisible()
    await picker.getByRole('checkbox', { name: `${org}/${org}-old` }).click()
    await picker.getByRole('checkbox', { name: `${org}/${org}-api` }).click()
    await expect(picker.getByText('1 of 3 picked')).toBeVisible()
    await picker.getByLabel('Business name').fill(`Business ${viewport.name}`)
    await picker.getByRole('button', { name: 'Save and continue' }).click()
    await expect(page).toHaveURL(new RegExp(`/b/${org}$`))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Set up Business ${viewport.name}`)
    await expect(step(page, /Name the business/)).toContainText(`${org}-www`)

    // 4. Standards: all built-in packs on; keep one to keep the grid small.
    const standards = step(page, /Pick standards/)
    await expect(standards).toHaveAttribute('aria-current', 'step')
    await expect(standards.getByRole('checkbox', { name: 'All built-in packs' })).toHaveAttribute('aria-checked', 'true')
    await expectAccessible(page)
    await shoot(page, '4-standards')
    await standards.getByRole('checkbox', { name: 'All built-in packs' }).click()
    await expect(standards.getByRole('alert')).toHaveText('Pick at least one pack.')
    await expect(standards.getByRole('button', { name: 'Save and continue' })).toBeDisabled()
    await standards.getByRole('checkbox', { name: 'Website' }).click()
    await standards.getByRole('button', { name: 'Save and continue' }).click()
    await expect(standards).toContainText('1 pack')

    // 5. Websites and context: a refusal says why; the repo's homepage is offered.
    const details = step(page, /Websites and business context/)
    await expect(details).toHaveAttribute('aria-current', 'step')
    await details.getByLabel('Website URL').fill('http://localhost:3000')
    await details.getByRole('button', { name: 'Add website' }).click()
    await expect(details.getByText('A website URL is a public host.')).toBeVisible()
    await shoot(page, '5-details-error')
    await details.getByRole('button', { name: `${org}.sk` }).click()
    await details.getByRole('button', { name: 'Add website' }).click()
    await expect(details.getByRole('list', { name: 'Websites' })).toBeVisible()
    await details.getByLabel('Business context').fill('A Slovak trade school: admissions, courses, news.')
    await details.getByRole('button', { name: 'Save context' }).click()
    await expect(details.getByRole('status')).toHaveText('Saved.')
    await expectAccessible(page)
    await shoot(page, '5-details')
    await details.getByRole('button', { name: 'Continue' }).click()
    await expect(details).toContainText('context written')

    // 6 is later; 7. The first run: the grid fills, then says how it went.
    await expect(step(page, /Connect your machine/)).toContainText('later release')
    const run = step(page, /First run/)
    await expect(run).toHaveAttribute('aria-current', 'step')
    await shoot(page, '7-first-run')
    await run.getByRole('button', { name: 'Run checks' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Business ${viewport.name}`)
    const status = page.getByTestId('run-status')
    await expect(status).toContainText('Checked', { timeout: 30_000 })
    const [, checked, total] = (await status.textContent())!.match(/(\d+) of (\d+) cells/)!
    expect(Number(checked)).toBe(Number(total))
    await expectAccessible(page)
    await shoot(page, '8-grid')

    // The Edit pane: rename, and the same forms as setup.
    await page.goto(`/b/${org}?edit=1`)
    await page.getByLabel('Business name').fill(`Renamed ${viewport.name}`)
    await page.getByRole('button', { name: 'Rename' }).click()
    await expect(page.getByText('Saved.')).toBeVisible()
    await shoot(page, '9-edit')

    await page.goto('/dashboard')
    const listed = page.getByRole('list', { name: 'Businesses' })
    await expect(listed).toContainText(`Renamed ${viewport.name}`)
    await expect(listed).toContainText('2 assets')
    await expect(listed).toContainText('Checked')
    await expectAccessible(page)
    await shoot(page, '10-dashboard')
  })

test('the details step can be put off, and taken up again', async ({ page, baseURL }, info) => {
  await signIn(page, baseURL, info, 'skipper', 'gho_skipsk')
  await page.goto('/onboarding/repos')
  const picker = page.getByRole('region', { name: '@skipsk' })
  await picker.getByRole('checkbox', { name: 'skipsk/skipsk-www' }).click()
  await picker.getByRole('button', { name: 'Save and continue' }).click()
  await step(page, /Pick standards/)
    .getByRole('button', { name: 'Save and continue' })
    .click()
  const details = step(page, /Websites and business context/)
  await details.getByRole('button', { name: 'Skip', exact: true }).click()
  await expect(details).toContainText('Skipped')
  await expect(step(page, /First run/)).toHaveAttribute('aria-current', 'step')
  await details.getByRole('link', { name: 'Set up' }).click()
  await expect(details.getByLabel('Business context')).toBeVisible()
})
