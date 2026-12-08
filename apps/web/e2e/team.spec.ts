import { expect, test } from '@playwright/test'
import { expectAccessible, shoot, signIn } from './helpers.ts'

// Runs against the local build with the GitHub stub; a preview talks to the real GitHub.
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub')

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const)
  test(`an owner invites a teammate, who gets in; assets get owners, on ${viewport.name}`, async ({ page, browser, baseURL }, info) => {
    test.setTimeout(90_000)
    const org = `team${viewport.name}`
    const mate = `mate-${viewport.name}`
    await page.setViewportSize(viewport)
    await signIn(page, baseURL, info, `${org}-owner`, `gho_${org}`)
    await page.goto('/onboarding/repos')
    await page
      .getByRole('region', { name: `@${org}` })
      .getByRole('checkbox', { name: `${org}/${org}-www` })
      .click()
    await page.getByRole('button', { name: 'Save and continue' }).click()
    await expect(page).toHaveURL(new RegExp(`/b/${org}-www$`))

    // The team is the account's: the owner, an invite with a refusal first.
    await page.goto(`/a/${org}/settings#team`)
    const team = page.locator('section[aria-labelledby=team]')
    await expect(team.getByRole('list', { name: 'Members' })).toContainText(`${org}-owner`)
    await team.getByLabel('Invite by GitHub login').fill('not a login!')
    await team.getByRole('button', { name: 'Invite' }).click()
    await expect(team.getByText('A GitHub login is letters, digits and hyphens')).toBeVisible()
    await team.getByLabel('Invite by GitHub login').fill(`@${mate}`)
    await team.getByRole('button', { name: 'Invite' }).click()
    await expect(team.getByRole('list', { name: 'Invites' })).toContainText(`@${mate}`)

    await expectAccessible(page)
    await shoot(page, 'team-0-account')

    // Who owns what, and the nightly check: the business's.
    await page.goto(`/b/${org}-www/settings`)
    const owners = page.locator('section[aria-labelledby=owners]')
    await owners.getByRole('combobox', { name: `Owner of ${org}-www` }).click()
    await page.getByRole('option', { name: `${org}-owner` }).click()
    await expect(owners.getByRole('combobox', { name: `Owner of ${org}-www` })).toContainText(`${org}-owner`)
    await expect(page.getByRole('listbox')).toHaveCount(0)
    const nightly = page.getByRole('switch', { name: 'Check changed repos every night' })
    await expect(nightly).toBeChecked()
    await nightly.click()
    await expect(nightly).not.toBeChecked()
    await expectAccessible(page)
    await shoot(page, 'team-1-settings')

    // The teammate signs in, in a browser of their own: the invite lets them in and makes them a member.
    const theirs = await browser.newContext({ viewport: viewport })
    const matePage = await theirs.newPage()
    await signIn(matePage, baseURL, info, mate, `gho_${mate}-org`)
    await matePage.goto('/dashboard')
    await expect(matePage.locator('tbody tr[data-testid="business-row"]')).toContainText(`${org}-www`)
    await matePage.goto(`/a/${org}/settings#team`)
    await expect(matePage.locator('section[aria-labelledby=team]').getByRole('list', { name: 'Members' })).toContainText('invited')
    await expect(matePage.getByText('Only an owner invites people and removes them.')).toBeVisible()
    await expectAccessible(matePage)
    await shoot(matePage, 'team-2-member')
    await theirs.close()

    // The owner sees them joined, and can remove them.
    await page.goto(`/a/${org}/settings#team`)
    await expect(page.getByRole('list', { name: 'Members' })).toContainText(`@${mate} · invited`)
    await page.getByRole('button', { name: new RegExp(`^Remove ${mate}`) }).click()
    await expect(page.getByRole('list', { name: 'Members' })).not.toContainText(mate)
  })
