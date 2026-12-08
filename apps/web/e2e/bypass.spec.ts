import { expect, test } from '@playwright/test'
import { expectAccessible, shoot, signIn } from './helpers.ts'

// Runs against the local build with the GitHub stub; a preview talks to the real GitHub.
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub')

test("an owner sets a website's firewall bypass secret, which is never shown again, and removes it", async ({ page, baseURL }, info) => {
  test.setTimeout(90_000)
  const org = 'bypassdesktop'
  await signIn(page, baseURL, info, `${org}-owner`, `gho_${org}`)
  await page.goto('/onboarding/repos')
  await page
    .getByRole('region', { name: `@${org}` })
    .getByRole('checkbox', { name: `${org}/${org}-www` })
    .click()
  await page.getByRole('button', { name: 'Save and continue' }).click()
  await expect(page).toHaveURL(new RegExp(`/b/${org}-www$`))

  await page.goto(`/b/${org}-www/settings#assets`)
  const sites = page.getByRole('region', { name: `Websites of ${org}-www` })
  await sites.getByRole('textbox', { name: `Website of ${org}-www` }).fill(`https://${org}.sk`)
  await sites.getByRole('button', { name: 'Add website' }).click()
  const form = page.getByRole('form', { name: `Firewall bypass secret of ${org}.sk` })
  await expect(form).toContainText('Not set')

  // A refusal first: too short for a header Vercel would take
  const field = form.getByLabel('Firewall bypass secret')
  await field.fill('short')
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form.getByText('a bypass secret is 16 to 256 characters')).toBeVisible()

  // Generated, shown until saved so it can be copied into the firewall, then gone from the page
  await form.getByRole('button', { name: 'Generate' }).click()
  const secret = await field.inputValue()
  expect(secret).toMatch(/^[A-Za-z0-9]{32}$/)
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(form).toContainText('Set. It is never shown again')
  await expect(field).toHaveValue('')
  await expectAccessible(page)
  await shoot(page, 'bypass-1-set')
  await page.reload()
  await expect(page.getByRole('form', { name: `Firewall bypass secret of ${org}.sk` })).toContainText('Set. It is never shown again')
  expect(await page.content()).not.toContain(secret)

  await page
    .getByRole('form', { name: `Firewall bypass secret of ${org}.sk` })
    .getByRole('button', { name: 'Remove' })
    .click()
  await expect(page.getByRole('form', { name: `Firewall bypass secret of ${org}.sk` })).toContainText('Not set')
})
