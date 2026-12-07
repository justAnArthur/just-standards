import { expect, type Page, test } from '@playwright/test'
import { expectAccessible, shoot, signIn } from './helpers.ts'

// The local build runs checks with the fake executor (made-up results, the same every time).
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub and the fake executor')

const step = (page: Page, title: RegExp) => page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) })

/** A business with one repo and its site on the Brand and SEO packs, checked once. */
async function checkedBusiness(page: Page, org: string) {
  await page.goto('/onboarding/repos')
  const picker = page.getByRole('region', { name: `@${org}` })
  await picker.getByRole('checkbox', { name: `${org}/${org}-www` }).click()
  await picker.getByRole('button', { name: 'Save and continue' }).click()
  const standards = step(page, /Pick standards/)
  await standards.getByRole('checkbox', { name: 'Every pack' }).click()
  await standards.getByRole('checkbox', { name: 'Brand', exact: true }).click()
  await standards.getByRole('checkbox', { name: 'SEO', exact: true }).click()
  await standards.getByRole('button', { name: 'Save and continue' }).click()
  const details = step(page, /Assets: websites and standards/)
  await details.getByRole('button', { name: `${org}.sk` }).click()
  await details.getByRole('button', { name: 'Add website' }).click()
  await expect(details.getByRole('list', { name: `Websites of ${org}-www` })).toBeVisible()
  return details
}

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const)
  test(`a cell, an item and a run open in detail, on ${viewport.name}`, async ({ page, baseURL }, info) => {
    test.setTimeout(90_000)
    const org = `details${viewport.name}`
    await page.setViewportSize(viewport)
    await signIn(page, baseURL, info, `${org}-owner`, `gho_${org}`)
    const details = await checkedBusiness(page, org)

    // From the standards picker: an item's own pane, with its recipe; Esc closes it.
    await details.getByRole('button', { name: new RegExp(`Standards for ${org}\\.sk`) }).click()
    await details.getByRole('button', { name: /items of Brand/ }).click()
    await details.getByRole('link', { name: 'About Favicon and touch icon' }).click()
    const itemPane = page.getByRole('dialog', { name: 'Favicon and touch icon' })
    await expect(itemPane.getByRole('heading', { name: 'Recipe' })).toBeVisible()
    await expect(itemPane.getByRole('heading', { name: 'Favicon and touch icon', level: 2 })).toBeFocused()
    await expect(page).toHaveURL(/item=brand%2Ficons|item=brand\/icons/)
    await expectAccessible(page)
    await shoot(page, 'details-1-item')
    await page.keyboard.press('Escape')
    await expect(itemPane).toBeHidden()
    await expect(page).not.toHaveURL(/item=/)

    await details.getByRole('button', { name: 'Continue' }).click()
    await step(page, /First run/)
      .getByRole('button', { name: 'Run checks' })
      .click()
    await expect(page.getByTestId('run-status')).toContainText('Checked', { timeout: 30_000 })

    // A cell from the grid: its result, history, item and recipe, at its own URL.
    await page.getByRole('button', { name: /^Favicon and touch icon: / }).click()
    await expect(page).toHaveURL(new RegExp(`cell=${org}-sk-site(%3A|:)brand(%2F|/)icons`))
    const cellUrl = page.url()
    const cellPane = page.getByRole('dialog', { name: `Favicon and touch icon on https://${org}.sk` })
    await expect(cellPane.getByRole('heading', { name: 'Evidence' })).toBeVisible()
    await expect(cellPane.getByRole('heading', { name: 'History' })).toBeVisible()
    await expect(cellPane.getByRole('heading', { name: 'Recipe' })).toBeVisible()
    await expectAccessible(page)
    await shoot(page, 'details-2-cell')

    // Tab stays in the pane.
    for (let i = 0; i < 30; i++) await page.keyboard.press('Tab')
    expect(await cellPane.evaluate(pane => pane.contains(document.activeElement))).toBe(true)

    // Shift+Tab from the title wraps inside the pane too.
    await cellPane.getByRole('heading', { name: 'Favicon and touch icon', level: 2 }).focus()
    await page.keyboard.press('Shift+Tab')
    expect(await cellPane.evaluate(pane => pane.contains(document.activeElement))).toBe(true)

    // Re-check runs that one item, not the whole business.
    await cellPane.getByRole('button', { name: 'Re-check' }).click()
    await page.keyboard.press('Escape')
    await expect(page.locator('section[aria-labelledby=runs]').getByRole('link').first()).toContainText('brand/icons', { timeout: 30_000 })
    await page.getByRole('button', { name: /^Favicon and touch icon: / }).click()
    await expect(page.getByRole('dialog').getByText('2 checks')).toBeVisible({ timeout: 30_000 })

    // Waive a failing cell, with a reason: the cell shows the waiver, and the settings list it.
    await page.keyboard.press('Escape')
    const failingCell = page.getByRole('button', { name: /: Fail$/ }).first()
    const failingName = (await failingCell.getAttribute('aria-label'))!.replace(/: Fail$/, '')
    await failingCell.click()
    const failingPane = page.getByRole('dialog')
    await failingPane.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('menuitem', { name: 'Waive…' }).click()
    await failingPane.getByLabel('Reason').fill('The client has no logo yet')
    await failingPane.getByRole('button', { name: 'Waive', exact: true }).click()
    await expect(failingPane.getByRole('heading', { name: 'Waiver' })).toBeVisible()
    await expect(failingPane).toContainText('The client has no logo yet')
    await expect(failingPane.getByLabel('Reason')).toBeHidden()
    await shoot(page, 'details-5-waived')
    await page.keyboard.press('Escape')
    // On a phone the grid scrolls sideways: the cell is there, maybe out of view.
    await expect(page.getByRole('button', { name: `${failingName}: Waived` })).toHaveCount(1)
    await page.getByRole('link', { name: 'Settings', exact: true }).first().click()
    const waivers = page.getByRole('list', { name: 'Waivers' })
    await expect(waivers).toContainText('The client has no logo yet')
    await expectAccessible(page)
    await shoot(page, 'details-6-settings')
    await waivers.getByRole('button', { name: /^Lift the waiver/ }).click()
    await expect(page.getByText('No waivers.')).toBeVisible()
    await page.goBack()

    // A deep link opens the same pane.
    await page.goto(cellUrl)
    await expect(page.getByRole('dialog', { name: `Favicon and touch icon on https://${org}.sk` })).toBeVisible()

    // The run that checked it.
    await page.getByRole('link', { name: 'The run that checked it last' }).click()
    await expect(page.getByRole('heading', { name: 'Check run', level: 1 })).toBeVisible()
    await expect(page.getByText('Done', { exact: true })).toBeVisible()
    await expect(page.getByRole('term').filter({ hasText: 'Ran on' })).toBeVisible()
    await expect(page.getByText('Made-up results (local development)')).toBeVisible()
    await expect(page.getByRole('status')).toContainText(/[1-9]\d* results? stored/)
    await expectAccessible(page)
    await shoot(page, 'details-3-run')

    // Back on the business: the runs list links to it.
    await page.getByRole('link', { name: 'Open the grid' }).click()
    const runs = page.getByRole('region', { name: 'Runs' }).or(page.locator('section[aria-labelledby=runs]'))
    await expect(runs.getByRole('link').first()).toContainText('Done')
    await shoot(page, 'details-4-runs')
  })
