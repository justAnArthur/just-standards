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
    test.setTimeout(90_000)
    const org = `${viewport.name}sk`
    await page.setViewportSize(viewport)

    // 1. Sign in: the journey ahead, muted.
    await page.goto('/sign-in')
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

    // 3. Pick repos: each one a business.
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
    await picker.getByRole('button', { name: 'Save and continue' }).click()
    // One repo picked: on to its business's setup.
    await expect(page).toHaveURL(new RegExp(`/b/${org}-www$`))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Set up ${org}-www`)
    await expect(step(page, /Pick repos/)).toContainText(`${org}/${org}-www`)

    // 4. Standards, the account's first: a pack source by its repo, then the packs, grouped; keep one to keep the grid small.
    const standards = step(page, /Pick standards/)
    await expect(standards).toHaveAttribute('aria-current', 'step')
    const sources = standards.getByRole('region', { name: 'Pack sources' })
    await sources.getByLabel('Add a pack source').fill('https://gitlab.com/nope/nope')
    await sources.getByRole('button', { name: 'Add source' }).click()
    await expect(sources.getByText('A pack source is a GitHub repo')).toBeVisible()
    await sources.getByLabel('Add a pack source').fill('https://github.com/stubpacks/standards-stub')
    await sources.getByRole('button', { name: 'Add source' }).click()
    await expect(sources.getByRole('link', { name: 'stubpacks/standards-stub' })).toBeVisible()
    await expect(sources).toContainText('1 pack · 2 items')
    await expect(sources).toContainText('@5ca1ab1')
    await expect(sources.getByRole('switch', { name: 'Trusted' })).not.toBeChecked()
    await expect(standards.getByRole('checkbox', { name: 'Every pack' })).toHaveAttribute('aria-checked', 'mixed')
    await expectAccessible(page)
    await shoot(page, '4-standards')
    await standards.getByRole('checkbox', { name: 'Every pack' }).click()
    await standards.getByRole('checkbox', { name: 'Every pack' }).click()
    await expect(standards.getByRole('alert')).toHaveText('Pick at least one pack.')
    await expect(standards.getByRole('button', { name: 'Save and continue' })).toBeDisabled()
    await standards.getByRole('checkbox', { name: 'Brand', exact: true }).click()
    await standards.getByRole('button', { name: 'Save and continue' }).click()
    await expect(standards).toContainText(`1 pack · 2 items · @${org}’s packs`)

    // 5. Assets: its repo, its websites, and the standards of each.
    const details = step(page, /Assets: websites and standards/)
    await expect(details).toHaveAttribute('aria-current', 'step')
    const repo = details.getByRole('region', { name: `Websites of ${org}-www` })
    await repo.getByLabel(`Website of ${org}-www`).fill('http://localhost:3000')
    await repo.getByRole('button', { name: 'Add website' }).click()
    await expect(repo.getByText('A website URL is a public host.')).toBeVisible()
    await shoot(page, '5-details-error')
    await repo.getByRole('button', { name: `${org}.sk` }).click()
    await repo.getByRole('button', { name: 'Add website' }).click()
    await expect(repo.getByRole('list', { name: `Websites of ${org}-www` })).toBeVisible()

    // The site inherits the business's packs; here it also follows the source's pack, and skips one item.
    await repo.getByRole('button', { name: new RegExp(`Standards for ${org}\\.sk`) }).click()
    const siteStandards = repo
      .getByRole('list', { name: `Websites of ${org}-www` })
      .getByRole('listitem')
      .first()
    await siteStandards.getByRole('checkbox', { name: 'Stub web' }).click()
    await expect(siteStandards.getByText('On here')).toBeVisible()
    await siteStandards.getByRole('button', { name: /items of Brand/ }).click()
    await siteStandards.getByRole('checkbox', { name: 'Favicon and touch icon' }).click()
    await expect(siteStandards.getByText('Off here')).toBeVisible()
    await expect(siteStandards.getByRole('button', { name: /1 of 2 items of Brand/ })).toBeVisible()
    await siteStandards.getByRole('button', { name: 'Save standards' }).click()
    await expect(siteStandards.getByRole('status')).toHaveText('Saved.')
    await expect(repo.getByRole('button', { name: new RegExp(`Standards for ${org}\\.sk`) })).toContainText('2 changed here')

    await details.getByLabel('Business context').fill('A Slovak trade school: admissions, courses, news.')
    await details.getByRole('button', { name: 'Save context' }).click()
    await expect(details.getByText('Saved.').last()).toBeVisible()
    await expectAccessible(page)
    await shoot(page, '5-details')
    await details.getByRole('button', { name: 'Continue' }).click()
    await expect(details).toContainText('1 asset with standards of its own')

    // 6 is later; 7. The first run: the grid fills, then says how it went.
    await expect(step(page, /Connect your machine/)).toContainText('Optional')
    const run = step(page, /First run/)
    await expect(run).toHaveAttribute('aria-current', 'step')
    await shoot(page, '7-first-run')
    await run.getByRole('button', { name: 'Run checks' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${org}-www`)
    const status = page.getByTestId('run-status')
    await expect(status).toContainText('Checked', { timeout: 30_000 })
    const [, checked, total] = (await status.textContent())!.match(/(\d+) of (\d+) cells/)!
    expect(Number(checked)).toBe(Number(total))
    // The site's 2 Brand items and the source's 2, less the icon item switched off: it isn't checked.
    expect(Number(total)).toBe(3)
    await expect(page.getByText('Stub web')).toBeVisible()
    await expectAccessible(page)
    await shoot(page, '8-grid')

    // The settings: rename, and the same forms as setup.
    await page.getByRole('link', { name: 'Settings' }).first().click()
    await expect(page.getByRole('heading', { name: 'General' })).toBeVisible()
    await page.getByLabel('Business name').fill('')
    await page.getByLabel('Business name').fill(`Renamed ${viewport.name}`)
    await page.getByRole('button', { name: 'Rename' }).click()
    await expect(page.getByText('Saved.').first()).toBeVisible()
    await expectAccessible(page)
    await shoot(page, '9-settings')

    // The table of every business: one row for it, with its account, score and last run, and its repo's and website's cells.
    await page.goto('/dashboard')
    const head = page.locator('tbody tr[data-testid="business-row"]', { hasText: `Renamed ${viewport.name}` })
    await expect(head).toContainText(`@${org}`)
    await expect(head.getByTestId('business-run')).toContainText('Checked')
    await expect(page.locator('tbody tr[data-kind]')).toHaveCount(0)
    await expectAccessible(page)
    await shoot(page, '10-dashboard')
  })

test('the details step can be put off, and taken up again', async ({ page, baseURL }, info) => {
  await signIn(page, baseURL, info, 'skipper', 'gho_skipsk')
  await page.goto('/onboarding/repos')
  const picker = page.getByRole('region', { name: '@skipsk' })
  await picker.getByRole('checkbox', { name: 'skipsk/skipsk-www' }).click()
  await picker.getByRole('button', { name: 'Save and continue' }).click()
  await expect(page).toHaveURL(/\/b\/skipsk-www$/)
  await step(page, /Pick standards/)
    .getByRole('button', { name: 'Save and continue' })
    .click()
  const details = step(page, /Assets: websites and standards/)
  await details.getByRole('button', { name: 'Skip', exact: true }).click()
  await expect(details).toContainText('Skipped')
  await expect(step(page, /First run/)).toHaveAttribute('aria-current', 'step')
  await details.getByRole('link', { name: 'Set up' }).click()
  await expect(details.getByLabel('Business context')).toBeVisible()
})
