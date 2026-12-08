import { expect, type Page, test } from '@playwright/test'
import { expectAccessible, shoot, signIn } from './helpers.ts'

// Runs against the local build with the GitHub stub (playwright.config.ts) and its pack source.
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub and the fake executor')

const step = (page: Page, title: RegExp) => page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) })

/** The row of the pack titled `title`. */
const row = (page: Page, title: string) => page.getByRole('listitem').filter({ has: page.getByRole('link', { name: title, exact: true }) })

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const)
  test(`every pack the business can follow, and one in detail, on ${viewport.name}`, async ({ page, baseURL }, info) => {
    test.setTimeout(90_000)
    const org = `packs${viewport.name}`
    await page.setViewportSize(viewport)
    await signIn(page, baseURL, info, `${org}-owner`, `gho_${org}`)

    // A business with one repo, before any pack source: the built-in packs alone.
    await page.goto('/onboarding/repos')
    const picker = page.getByRole('region', { name: `@${org}` })
    await picker.getByRole('checkbox', { name: `${org}/${org}-www` }).click()
    await picker.getByRole('button', { name: 'Save and continue' }).click()
    await expect(page).toHaveURL(new RegExp(`/b/${org}-www$`))
    await page.goto(`/b/${org}-www/packs`)
    await expect(page.getByRole('heading', { level: 2, name: 'Web' })).toBeVisible()
    await expect(page.getByText('built-in packs only')).toBeVisible()
    await expect(page.getByRole('link', { name: `@${org}’s packs` })).toHaveAttribute('href', `/a/${org}/settings#packs`)
    // Every built-in pack is on by default; the repo follows the code ones, and the Brand pack waits for a website.
    await expect(page.getByText('By default', { exact: true }).first()).toBeVisible()
    await expect(row(page, 'Brand')).toContainText('By default, on no asset')
    await expect(row(page, 'Brand')).toContainText('Not checked')
    await expect(page.getByRole('navigation', { name: 'Business' }).getByRole('link', { name: 'Packs' })).toHaveAttribute('aria-current', 'page')

    // The source, from the setup's Pick standards step (the account's first); the account keeps the Brand pack only.
    await page.goto(`/b/${org}-www`)
    const standards = step(page, /Pick standards/)
    const sources = standards.getByRole('region', { name: 'Pack sources' })
    await sources.getByLabel('Add a pack source').fill('https://github.com/stubpacks/standards-stub')
    await sources.getByRole('button', { name: 'Add source' }).click()
    await expect(sources.getByRole('link', { name: 'stubpacks/standards-stub' })).toBeVisible()
    await standards.getByRole('checkbox', { name: 'Every pack' }).click()
    await standards.getByRole('checkbox', { name: 'Every pack' }).click()
    await standards.getByRole('checkbox', { name: 'Brand', exact: true }).click()
    await standards.getByRole('button', { name: 'Save and continue' }).click()
    await expect(standards).toContainText(`1 pack · 2 items · @${org}’s packs`)

    // The list: the built-in groups, then the source's, with its repo and commit; the source's pack nobody follows.
    await page.goto(`/b/${org}-www/packs`)
    const source = page.getByRole('region', { name: 'stubpacks/standards-stub' })
    await expect(source.getByRole('link', { name: 'stubpacks/standards-stub at 5ca1ab1 on GitHub' })).toHaveText('@5ca1ab1')
    await expect(row(page, 'Stub web')).toContainText('v1')
    await expect(row(page, 'Stub web')).toContainText('2 items')
    await expect(row(page, 'Stub web')).toContainText('Not followed')
    await expect(row(page, 'Brand')).toContainText('By default, on no asset')
    await expect(page.getByText('1 pack source')).toBeVisible()
    await expectAccessible(page)
    await shoot(page, 'packs-1-list')

    // A pack in the pane: its items; one of them opens the item's pane, which closes back to the pack.
    await row(page, 'Stub web').getByRole('link', { name: 'Stub web' }).click()
    await expect(page).toHaveURL(/pack=stub-web/)
    const packPane = page.getByRole('dialog', { name: 'Stub web pack' })
    await expect(packPane.getByRole('heading', { name: 'Stub web', level: 2 })).toBeFocused()
    await expect(packPane.getByRole('heading', { name: 'Items' })).toBeVisible()
    await expect(packPane).toContainText('Two made-up website items from a pack source.')
    await expectAccessible(page)
    await shoot(page, 'packs-2-pack')

    await packPane.getByRole('button', { name: /Opening hours shown/ }).click()
    await expect(page).toHaveURL(/item=stub-web(%2F|\/)hours/)
    const itemPane = page.getByRole('dialog', { name: 'Opening hours shown' })
    await expect(itemPane.getByRole('heading', { name: 'Opening hours shown', level: 2 })).toBeFocused()
    await expect(itemPane.getByRole('heading', { name: 'Recipe' })).toBeVisible()
    await expectAccessible(page)
    await shoot(page, 'packs-3-item')
    await page.keyboard.press('Escape')
    await expect(itemPane).toBeHidden()
    await expect(page.getByRole('dialog', { name: 'Stub web pack' })).toBeVisible()
    await expect(page).not.toHaveURL(/item=/)

    // Esc on the pack closes it too.
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page).not.toHaveURL(/pack=/)

    // A deep link opens the same pane; an unknown pack opens nothing.
    await page.goto(`/b/${org}-www/packs?pack=brand`)
    await expect(page.getByRole('dialog', { name: 'Brand pack' })).toBeVisible()
    await page.goto(`/b/${org}-www/packs?pack=nope`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Once checked: the repo's site follows the Brand pack, and its row carries the pack's coverage.
    await page.goto(`/b/${org}-www`)
    const details = step(page, /Assets: websites and standards/)
    await details.getByRole('button', { name: `${org}.sk` }).click()
    await details.getByRole('button', { name: 'Add website' }).click()
    await expect(details.getByRole('list', { name: `Websites of ${org}-www` })).toBeVisible()
    await details.getByRole('button', { name: 'Continue' }).click()
    await step(page, /First run/)
      .getByRole('button', { name: 'Run checks' })
      .click()
    await expect(page.getByTestId('run-status')).toContainText('Checked', { timeout: 30_000 })
    await page.getByRole('navigation', { name: 'Business' }).getByRole('link', { name: 'Packs' }).click()
    await expect(page).toHaveURL(new RegExp(`/b/${org}-www/packs$`))
    await expect(row(page, 'Brand')).toContainText('By default')
    await expect(row(page, 'Brand').getByRole('meter', { name: 'Brand coverage' })).toBeVisible()
    await expect(row(page, 'Brand')).toContainText(/\d+%/)
    await expect(row(page, 'Stub web')).toContainText('Not followed')
    await expectAccessible(page)
    await shoot(page, 'packs-4-checked')
  })

test('a pack source row: an owner trusts it, a member cannot unless an admin of its repo, and a refused removal says why', async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.setTimeout(90_000)
  const org = 'packstrust'
  const mate = 'mate-packstrust'
  const admin = 'admin-packstrust'
  await signIn(page, baseURL, info, `${org}-owner`, `gho_${org}`)
  await page.goto('/onboarding/repos')
  const picker = page.getByRole('region', { name: `@${org}` })
  await picker.getByRole('checkbox', { name: `${org}/${org}-www` }).click()
  await picker.getByRole('button', { name: 'Save and continue' }).click()
  await expect(page).toHaveURL(new RegExp(`/b/${org}-www$`))

  // The account's packs and sources, in its settings.
  const settings = `/a/${org}/settings#packs`
  await page.goto(settings)
  const sources = (on: Page) => on.locator('section[aria-labelledby=packs]').getByRole('region', { name: 'Pack sources' })
  const source = (on: Page) =>
    sources(on)
      .getByRole('listitem')
      .filter({ has: on.getByRole('link', { name: 'stubpacks/standards-stub' }) })
  const trusted = (on: Page) => source(on).getByRole('switch', { name: 'Trusted' })
  await sources(page).getByLabel('Add a pack source').fill('https://github.com/stubpacks/standards-stub')
  await sources(page).getByRole('button', { name: 'Add source' }).click()
  await expect(source(page)).toBeVisible()

  // The owner trusts it, and it stays trusted after a reload; then not.
  await expect(trusted(page)).not.toBeChecked()
  await trusted(page).click()
  await expect(source(page)).toContainText('Its checks get the run’s read-only repo token.')
  await expect(source(page).getByRole('alert')).toHaveCount(0)
  await page.reload()
  await expect(trusted(page)).toBeChecked()
  await trusted(page).click()
  await expect(source(page)).toContainText('Untrusted: a run with its packs gets no GitHub token.')
  await page.reload()
  await expect(trusted(page)).not.toBeChecked()

  // Read again goes through.
  await source(page).getByRole('button', { name: 'Read again' }).click()
  await expect(source(page).getByRole('button', { name: 'Read again' })).toBeEnabled()
  await expect(source(page).getByRole('alert')).toHaveCount(0)

  // A member sees the switch, off to them, with why: only an owner, or an admin of the source's repo, trusts it.
  await page.goto(`/a/${org}/settings#team`)
  for (const login of [mate, admin]) {
    await page.getByLabel('Invite by GitHub login').fill(`@${login}`)
    await page.getByRole('button', { name: 'Invite', exact: true }).click()
    await expect(page.getByRole('list', { name: 'Invites' })).toContainText(`@${login}`)
  }
  const theirs = await browser.newContext()
  const matePage = await theirs.newPage()
  await signIn(matePage, baseURL, info, mate, `gho_${mate}-org`)
  await matePage.goto(settings)
  await expect(trusted(matePage)).toBeDisabled()
  await expect(source(matePage)).toContainText('Only an owner of the account, or an admin of stubpacks/standards-stub, can change it.')
  await theirs.close()

  // A member who is an admin of the source's repo on GitHub trusts it, and untrusts it.
  const adminContext = await browser.newContext()
  const adminPage = await adminContext.newPage()
  await signIn(adminPage, baseURL, info, admin, `gho_${admin}-repoadmin`)
  await adminPage.goto(settings)
  await expect(trusted(adminPage)).toBeEnabled()
  await expect(source(adminPage)).not.toContainText('can change it')
  await trusted(adminPage).click()
  await expect(source(adminPage)).toContainText('Its checks get the run’s read-only repo token.')
  await expect(source(adminPage).getByRole('alert')).toHaveCount(0)
  await adminPage.reload()
  await expect(trusted(adminPage)).toBeChecked()
  await trusted(adminPage).click()
  await expect(source(adminPage)).toContainText('Untrusted: a run with its packs gets no GitHub token.')
  await adminPage.reload()
  await expect(trusted(adminPage)).not.toBeChecked()
  await adminContext.close()

  // The account follows only the source's pack: removing the source is refused, in words.
  await page.goto(settings)
  const standards = page.locator('section[aria-labelledby=packs]')
  await standards.getByRole('checkbox', { name: 'Every pack' }).click()
  await standards.getByRole('checkbox', { name: 'Every pack' }).click()
  await standards.getByRole('button', { name: /^stubpacks\/standards-stub Pack source/ }).click()
  await standards.getByRole('checkbox', { name: 'Stub web', exact: true }).click()
  await standards.getByRole('button', { name: /Save/ }).click()
  await expect(standards.getByText('Saved.')).toBeVisible()
  await source(page).getByRole('button', { name: 'Remove' }).click()
  await expect(source(page).getByRole('alert')).toHaveText("The account follows only stubpacks/standards-stub's packs: pick another pack first.")

  // With a built-in pack on too, it goes.
  await standards.getByRole('checkbox', { name: 'Brand', exact: true }).click()
  await standards.getByRole('button', { name: /Save/ }).click()
  await expect(standards.getByText('Saved.')).toBeVisible()
  await source(page).getByRole('button', { name: 'Remove' }).click()
  await expect(source(page)).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('link', { name: 'stubpacks/standards-stub' })).toHaveCount(0)
})
