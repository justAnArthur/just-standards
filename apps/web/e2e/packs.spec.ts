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
    await expect(page).toHaveURL(new RegExp(`/b/${org}$`))
    await page.goto(`/b/${org}/packs`)
    await expect(page.getByRole('heading', { level: 2, name: 'Web' })).toBeVisible()
    await expect(page.getByText('built-in packs only')).toBeVisible()
    await expect(page.getByText('No pack sources yet')).toBeVisible()
    // Every built-in pack is on by default; the repo follows the code ones, and the Website pack waits for a website.
    await expect(page.getByText('By default', { exact: true }).first()).toBeVisible()
    await expect(row(page, 'Website')).toContainText('By default, on no asset')
    await expect(row(page, 'Website')).toContainText('Not checked')
    await expect(page.getByRole('navigation', { name: 'Business' }).getByRole('link', { name: 'Packs' })).toHaveAttribute('aria-current', 'page')

    // The source, from the setup's Pick standards step; the business keeps the Website pack only.
    await page.goto(`/b/${org}`)
    const standards = step(page, /Pick standards/)
    const sources = standards.getByRole('region', { name: 'Pack sources' })
    await sources.getByLabel('Add a pack source').fill('https://github.com/stubpacks/standards-stub')
    await sources.getByRole('button', { name: 'Add source' }).click()
    await expect(sources.getByRole('link', { name: 'stubpacks/standards-stub' })).toBeVisible()
    await standards.getByRole('checkbox', { name: 'Every pack' }).click()
    await standards.getByRole('checkbox', { name: 'Every pack' }).click()
    await standards.getByRole('checkbox', { name: 'Website', exact: true }).click()
    await standards.getByRole('button', { name: 'Save and continue' }).click()
    await expect(standards).toContainText('1 pack · 18 items · 1 pack source')

    // The list: the built-in groups, then the source's, with its repo and commit; the source's pack nobody follows.
    await page.goto(`/b/${org}/packs`)
    const source = page.getByRole('region', { name: 'stubpacks/standards-stub' })
    await expect(source.getByRole('link', { name: 'stubpacks/standards-stub at 5ca1ab1 on GitHub' })).toHaveText('@5ca1ab1')
    await expect(row(page, 'Stub web')).toContainText('v1')
    await expect(row(page, 'Stub web')).toContainText('2 items')
    await expect(row(page, 'Stub web')).toContainText('Not followed')
    await expect(row(page, 'Website')).toContainText('By default, on no asset')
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
    await page.goto(`/b/${org}/packs?pack=website`)
    await expect(page.getByRole('dialog', { name: 'Website pack' })).toBeVisible()
    await page.goto(`/b/${org}/packs?pack=nope`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Once checked: the repo's site follows the Website pack, and its row carries the pack's coverage.
    await page.goto(`/b/${org}`)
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
    await expect(page).toHaveURL(new RegExp(`/b/${org}/packs$`))
    // A fresh load before the screenshot: right after the client-side step from the grid, Chrome's screenshot hangs.
    await page.reload()
    await expect(row(page, 'Website')).toContainText('By default')
    await expect(row(page, 'Website').getByRole('meter', { name: 'Website coverage' })).toBeVisible()
    await expect(row(page, 'Website')).toContainText(/\d+%/)
    await expect(row(page, 'Stub web')).toContainText('Not followed')
    await expectAccessible(page)
    await shoot(page, 'packs-4-checked')
  })
