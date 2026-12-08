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
  await expect(page).toHaveURL(/\/b\/runnersk-www$/)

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
