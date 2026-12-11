import { expect, test } from '@playwright/test'

test('signs in and the dashboard greets the GitHub login', async ({ page, baseURL }, info) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Sign in with GitHub' }).first()).toBeVisible()

  const response = await page.request.post('/api/auth/test/sign-in', {
    headers: { origin: baseURL!, 'x-test-sign-in-secret': String(info.config.metadata.testSignInSecret) },
    data: { login: 'octocat' },
  })
  expect(response.status()).toBe(200)

  await page.goto('/')
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByRole('heading', { name: 'Hi @octocat' })).toBeVisible()

  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.getByRole('button', { name: 'Sign in with GitHub' }).first()).toBeVisible()
})

test('the dashboard sends a signed-out visitor to sign in', async ({ page }) => {
  await page.goto('/dashboard')
  await expect(page).toHaveURL(/\/sign-in$/)
})
