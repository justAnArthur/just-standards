import { expect, test } from '@playwright/test'

// Runs against the local build with the GitHub stub (playwright.config.ts); a preview talks to the real GitHub.
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub')

test('install, pick repos, rename the business', async ({ page, baseURL }, info) => {
  const response = await page.request.post('/api/auth/test/sign-in', {
    headers: { origin: baseURL!, 'x-test-sign-in-secret': String(info.config.metadata.testSignInSecret) },
    data: { login: 'justAnArthur', githubToken: 'gho_stub' },
  })
  expect(response.status()).toBe(200)

  // GitHub sends people back here after they install the App.
  await page.goto('/onboarding/repos?installation_id=4242&setup_action=install')
  const uteg = page.getByRole('region', { name: /utegsk/ })
  await expect(uteg.getByLabel('utegsk/uteg-www')).toBeVisible()
  await uteg.getByLabel('utegsk/uteg-www').check()
  await uteg.getByRole('button', { name: /Save/ }).click()

  await expect(page).toHaveURL(/\/b\/utegsk$/)
  await expect(page.getByRole('listitem').filter({ hasText: 'uteg-www' })).toContainText('utegsk/uteg-www')

  await page.getByLabel('Name').fill('UTEG')
  await page.getByRole('button', { name: 'Rename' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('UTEG')

  await page.goto('/dashboard')
  await expect(page.getByRole('list', { name: 'Businesses' })).toContainText('UTEG')
  await expect(page.getByRole('list', { name: 'Businesses' })).toContainText('1 asset')
})
