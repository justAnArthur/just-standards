import { expect, test } from '@playwright/test'

// The local build runs checks with the fake executor (made-up results, the same every time).
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub and the fake executor')

test('add a website, press Run, and watch the grid fill', async ({ page, baseURL }, info) => {
  await page.request.post('/api/auth/test/sign-in', {
    headers: { origin: baseURL!, 'x-test-sign-in-secret': String(info.config.metadata.testSignInSecret) },
    data: { login: 'runner', githubToken: 'gho_stub' },
  })
  await page.goto('/onboarding/repos?installation_id=4242')
  await page
    .getByRole('region', { name: /utegsk/ })
    .getByLabel('utegsk/uteg-www')
    .check()
  await page.getByRole('button', { name: /Save/ }).click()
  await expect(page).toHaveURL(/\/b\/utegsk$/)

  // Keep the grid small: one pack.
  for (const box of await page.locator('input[name=pack]').all()) await box.uncheck()
  await page.locator('input[name=pack][value=website]').check()
  await page.getByRole('button', { name: 'Save standards' }).click()

  await page.getByLabel('Website URL').fill('https://uteg.sk')
  await page.getByRole('button', { name: 'Add website' }).click()
  await expect(page.getByLabel('URL of uteg.sk')).toHaveValue('https://uteg.sk')

  await page.getByRole('button', { name: 'Run checks' }).click()
  const status = page.getByTestId('run-status')
  await expect(status).toContainText('Last run: done', { timeout: 30_000 })
  await expect(status).not.toContainText(' 0 of ')
  const [, checked, total] = (await status.textContent())!.match(/(\d+) of (\d+) cells/)!
  expect(Number(checked)).toBe(Number(total))
  await expect(page.getByRole('button', { name: 'Run checks' })).toBeEnabled()
  await page.screenshot({ path: 'test-results/grid.png', fullPage: true })
})
