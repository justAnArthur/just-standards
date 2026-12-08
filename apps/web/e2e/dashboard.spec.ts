import { expect, test } from '@playwright/test'
import { expectAccessible, shoot, signIn } from './helpers.ts'

// The local build runs checks with the fake executor (made-up results, the same every time).
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub and the fake executor')

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const

for (const viewport of VIEWPORTS)
  test(`one table of every business across accounts, and a business's own page, on ${viewport.name}`, async ({ page, baseURL }, info) => {
    test.setTimeout(120_000)
    const [one, two] = [`taba${viewport.name}sk`, `tabb${viewport.name}sk`]
    await page.setViewportSize(viewport)
    await signIn(page, baseURL, info, `tables-${viewport.name}`, `gho_${one}+${two}`)

    // Two repos of the first account: two businesses, and the table of that account.
    await page.goto('/onboarding/repos')
    const first = page.getByRole('region', { name: `@${one}` })
    await first.getByRole('checkbox', { name: `${one}/${one}-www` }).click()
    await first.getByRole('checkbox', { name: `${one}/${one}-api` }).click()
    await first.getByRole('button', { name: 'Save and continue' }).click()
    await expect(page).toHaveURL(new RegExp(`/dashboard\\?account=${one}$`))
    // One of the second: its own business, set up from its page.
    await page.goto('/onboarding/repos')
    const second = page.getByRole('region', { name: `@${two}` })
    await second.getByRole('checkbox', { name: `${two}/${two}-www` }).click()
    await second.getByRole('button', { name: 'Save and continue' }).click()
    await expect(page).toHaveURL(new RegExp(`/b/${two}-www$`))

    // Every business on one row: name, account, score, last run, and its assets' cells.
    await page.goto('/dashboard')
    const heads = page.locator('tbody tr[data-testid="business-row"]')
    await expect(heads).toHaveCount(3)
    await expect(heads.nth(0)).toContainText(`${one}-api`)
    await expect(heads.nth(0)).toContainText(`@${one}`)
    await expect(heads.nth(2)).toContainText(`${two}-www`)
    await expect(heads.nth(2)).toContainText(`@${two}`)
    await expect(heads.first().getByTestId('business-run')).toHaveText('Not checked yet')
    await expect(page.locator('tbody tr[data-kind]')).toHaveCount(0)
    await expect(page.getByText(/over 3 assets in 3 businesses/)).toBeVisible()

    // Run checks for all: a run per business, the table fills.
    await page.getByRole('button', { name: 'Run checks', exact: true }).click()
    for (const index of [0, 1, 2]) await expect(heads.nth(index).getByTestId('business-run')).toContainText('Checked', { timeout: 45_000 })
    await expect(page.getByTestId('run-status')).toContainText('3 businesses')
    await expectAccessible(page)
    await shoot(page, 'table-1-all')

    // Filters: one account, then failing only.
    await page.goto(`/dashboard?account=${two}`)
    await expect(heads).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Run checks of 1' })).toBeVisible()
    await page.goto('/dashboard')
    await page.getByRole('checkbox', { name: 'Failing only' }).click()
    await expect(page).toHaveURL(/failing=1/)
    const failing = await heads.count()
    expect(failing).toBeGreaterThan(0)
    expect(failing).toBeLessThanOrEqual(3)
    await page.getByRole('checkbox', { name: 'Failing only' }).click()
    await expect(heads).toHaveCount(3)

    // One business's Run.
    await page.getByRole('button', { name: `Run checks of ${one}-api` }).click()
    await expect(heads.nth(0).getByTestId('business-run')).toContainText('Checked', { timeout: 45_000 })

    // A business's failing cells are picked together, never with another's.
    const box = page.getByRole('checkbox', { name: new RegExp(`^Pick the (\\d+) failing cells in ${one}-www$`) })
    if (await box.count()) {
      const count = (await box.getAttribute('aria-label'))!.match(/(\d+)/)![1]
      await box.click()
      await expect(page.getByText(new RegExp(`^${count} failing (in ${one}-www|on )`))).toBeVisible()
      // No worker yet: a plain Fix N, off, never "Fix N with undefined".
      await expect(page.getByRole('button', { name: `Fix ${count}`, exact: true })).toBeDisabled()
      await expect(page.getByText(/with undefined/)).toHaveCount(0)
      await page.getByRole('button', { name: 'Clear' }).click()
    }

    // A cell opens its pane here, and the pane names its business's cell.
    await page.locator('tbody tr[data-testid="business-row"]').first().locator('td').getByRole('button').first().click()
    await expect(page).toHaveURL(new RegExp(`cell=${one}-api(%2F|/)${one}-api(%3A|:)`))
    await expect(page.getByRole('dialog')).toBeVisible()
    await shoot(page, 'table-2-cell')

    // The business's own page: the same grid for it alone, and its tabs.
    await page.goto(`/b/${one}-www`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${one}-www`)
    await expect(page.getByRole('navigation', { name: 'Business' }).getByRole('link')).toHaveText(['Grid', 'History', 'Runs', 'Packs', 'Settings'])
    await expect(page.locator('tbody tr[data-testid="business-row"]')).toHaveCount(1)
    await expect(page.getByText(/over 1 asset in 1 business/)).toBeVisible()

    // Its website, from its settings: the grid then has the repo row and the website row.
    await page.goto(`/b/${one}-www/settings`)
    const sites = page.getByRole('region', { name: `Websites of ${one}-www` })
    await sites.getByRole('button', { name: `${one}.sk` }).click()
    await sites.getByRole('button', { name: 'Add website' }).click()
    await expect(sites.getByRole('list', { name: `Websites of ${one}-www` })).toBeVisible()
    await page.goto(`/b/${one}-www`)
    await expect(page.locator('tbody th')).toHaveText([
      new RegExp(`^${one}-www`),
      new RegExp(`^${one}/${one}-www\\s*repo`),
      new RegExp(`^${one}\\.sk\\s*website`),
    ])
    await expectAccessible(page)
    await shoot(page, 'table-3-business')

    // The old address of an account's business leads to the account.
    await page.goto(`/b/${one}`)
    await expect(page).toHaveURL(new RegExp(`/dashboard\\?account=${one}$`))
    await page.goto(`/b/${one}/settings`)
    await expect(page).toHaveURL(new RegExp(`/a/${one}/settings$`))
    await expect(page.getByRole('heading', { name: 'Team' })).toBeVisible()
    await expect(page.getByRole('list', { name: `Businesses of @${one}` }).getByRole('link')).toHaveText([`${one}-api`, `${one}-www`])
    await expectAccessible(page)
    await shoot(page, 'table-4-account')
  })
