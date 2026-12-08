import { expect, test } from '@playwright/test'
import { signIn } from './helpers.ts'

// The local build runs checks with the fake executor (made-up results, the same every time).
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub and the fake executor')

test('a second run from the grid fills it again', async ({ page, baseURL }, info) => {
  await signIn(page, baseURL, info, 'runner', 'gho_runnersk')
  await page.goto('/onboarding/repos')
  const picker = page.getByRole('region', { name: '@runnersk' })
  await picker.getByRole('checkbox', { name: 'runnersk/runnersk-www' }).click()
  await picker.getByRole('button', { name: 'Save and continue' }).click()
  await expect(page).toHaveURL(/\/b\/runnersk$/)

  // Keep the grid small: one pack.
  const standards = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /Pick standards/ }) })
  await standards.getByRole('checkbox', { name: 'Every pack' }).click()
  await standards.getByRole('checkbox', { name: 'Brand', exact: true }).click()
  await standards.getByRole('button', { name: 'Save and continue' }).click()
  await page.getByRole('button', { name: 'Skip', exact: true }).click()
  await page.getByRole('button', { name: 'Run checks' }).click()

  const status = page.getByTestId('run-status')
  await expect(status).toContainText('Checked', { timeout: 30_000 })
  const first = await status.textContent()

  // Again, from the title bar.
  await page.getByRole('button', { name: 'Run checks' }).click()
  await expect(page.getByRole('button', { name: 'Run checks' })).toBeEnabled({ timeout: 30_000 })
  await expect(status).toContainText('Checked')
  expect(first).toMatch(/(\d+) of \1 cells/)
})

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const

for (const viewport of VIEWPORTS)
  test(`the grid groups its rows by project, each repo with its websites, on ${viewport.name}`, async ({ page, baseURL }, info) => {
    test.setTimeout(90_000)
    const org = `proj${viewport.name}sk`
    await page.setViewportSize(viewport)
    await signIn(page, baseURL, info, `proj-${viewport.name}`, `gho_${org}`)
    await page.goto('/onboarding/repos')
    const picker = page.getByRole('region', { name: `@${org}` })
    await picker.getByRole('checkbox', { name: `${org}/${org}-www` }).click()
    await picker.getByRole('checkbox', { name: `${org}/${org}-api` }).click()
    await picker.getByRole('button', { name: 'Save and continue' }).click()
    await expect(page).toHaveURL(new RegExp(`/b/${org}$`))

    // Every pack, so repo and website items both show and some cells fail.
    const standards = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: /Pick standards/ }) })
    await standards.getByRole('button', { name: 'Save and continue' }).click()

    // A website under the www repo; the api repo has none.
    const www = page.getByRole('region', { name: `${org}-www` })
    await www.getByRole('button', { name: `${org}.sk` }).click()
    await www.getByRole('button', { name: 'Add website' }).click()
    await expect(www.getByRole('list', { name: `Websites of ${org}-www` })).toBeVisible()
    await page
      .getByRole('listitem')
      .filter({ has: page.getByRole('heading', { name: /Assets: websites and standards/ }) })
      .getByRole('button', { name: 'Continue' })
      .click()
    await page.getByRole('button', { name: 'Run checks' }).first().click()
    await expect(page.getByTestId('run-status')).toContainText('Checked', { timeout: 30_000 })

    // The header counts by kind; the grid by project.
    await expect(page.getByRole('heading', { level: 1 }).locator('..')).toContainText('2 repos · 1 website ·')
    await expect(page.getByText(/over 3 assets in 2 projects/)).toBeVisible()

    // Rows read: project, its repo, its websites; projects by name.
    const heads = page.locator('tbody th')
    await expect(heads).toHaveText(
      [`${org}-api`, `${org}/${org}-api repo`, `${org}-www`, `${org}/${org}-www repo`, `${org}.sk website`].map(
        text => new RegExp(`^${text.replaceAll('.', '\\.').replace(' ', '\\s*')}`),
      ),
    )
    await expect(page.getByTestId('project-row')).toHaveCount(2)

    // The project's box picks the failing cells of all its assets, and each asset's box shows it.
    const project = page.getByRole('checkbox', { name: new RegExp(`^Pick the (\\d+) failing cells in ${org}-www$`) })
    if (await project.count()) {
      const count = (await project.getAttribute('aria-label'))!.match(/(\d+)/)![1]
      await project.click()
      await expect(page.getByText(new RegExp(`^${count} failing (in ${org}-www|on )`))).toBeVisible()
      for (const name of [`${org}/${org}-www`, `${org}.sk`]) {
        const box = page.locator('tbody tr').filter({ hasText: name }).getByRole('checkbox')
        if (await box.count()) await expect(box).toBeChecked()
      }
      // No worker yet: a plain Fix N, off, never "Fix N with undefined".
      await expect(page.getByRole('button', { name: `Fix ${count}`, exact: true })).toBeDisabled()
      await expect(page.getByText(/with undefined/)).toHaveCount(0)
      await page.getByRole('button', { name: 'Clear' }).click()
      await expect(project).not.toBeChecked()
    }

    // A website's cell still opens its pane.
    await page.locator('tbody tr[data-kind="website"]').getByRole('button').first().click()
    await expect(page).toHaveURL(/[?&]cell=/)
  })
