import { expect, test } from '@playwright/test'
import { expectAccessible, shoot, signIn } from './helpers.ts'

// Runs against the local build; the runner is played by API calls, as just-standards-runner makes them.
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub')

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const)
  test(`a machine pairs, beats, and gets worker presets, on ${viewport.name}`, async ({ page, baseURL }, info) => {
    test.setTimeout(90_000)
    const org = `machines${viewport.name}`
    await page.setViewportSize(viewport)
    await signIn(page, baseURL, info, `${org}-owner`, `gho_${org}`)

    // None yet: how to connect one.
    await page.goto('/machines')
    await expect(page.getByText('None connected yet.')).toBeVisible()
    await expect(page.getByLabel('Start pairing', { exact: true })).toHaveText('bunx just-standards-runner connect')
    await expectAccessible(page)
    await shoot(page, 'machines-1-none')

    // The runner's connect: a code to approve.
    const start = await page.request.post('/api/v1/pair/start', { data: { name: `studio-${viewport.name}`, platform: 'darwin' } })
    expect(start.status()).toBe(200)
    const { deviceCode, userCode, verificationUriComplete } = await start.json()
    expect(verificationUriComplete).toContain(`/machines/pair?code=${userCode}`)
    const poll = () => page.request.post('/api/v1/pair/poll', { data: { deviceCode } })
    expect((await poll()).status()).toBe(202)

    // A wrong code, then the right one.
    await page.goto('/machines/pair?code=ZZZZ-ZZZZ')
    await expect(page.getByRole('alert').filter({ hasText: 'isn’t waiting' })).toBeVisible()
    await page.getByLabel('The code your terminal shows').fill(userCode.toLowerCase())
    await page.getByRole('button', { name: 'Look it up' }).click()
    await expect(page.getByRole('heading', { name: `Connect “studio-${viewport.name}” to @${org}-owner?` })).toBeVisible()
    await expectAccessible(page)
    await shoot(page, 'machines-2-approve')
    // A link alone doesn't connect: the code is typed, as the terminal shows it.
    await page.getByLabel('Type the code your terminal shows').fill('ZZZZ-ZZZZ')
    await page.getByRole('button', { name: 'Connect' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'isn’t the code' })).toBeVisible()
    await page.getByLabel('Type the code your terminal shows').fill(userCode)
    await page.getByRole('button', { name: 'Connect' }).click()
    await expect(page.getByRole('status')).toContainText('Connected')

    // The runner's next poll gets its token; its heartbeat brings the machine online with a default preset.
    await page.waitForTimeout(4_500)
    const approved = await poll()
    expect(approved.status()).toBe(200)
    const { token } = await approved.json()
    const beat = await page.request.post('/api/v1/runner/heartbeat', {
      headers: { authorization: `Bearer ${token}` },
      data: { version: '0.1.0', platform: 'darwin', profiles: [{ configDir: '~/.claude', label: 'default', signedIn: true }], checkouts: [] },
    })
    expect(beat.status()).toBe(200)
    expect((await beat.json()).workers).toEqual([expect.objectContaining({ id: 'default', profile: '~/.claude' })])
    expect(
      (await page.request.post('/api/v1/runner/heartbeat', { headers: { authorization: 'Bearer jsr_wrong-token-wrong-token-0000' }, data: {} })).status(),
    ).toBe(401)

    await page.goto('/machines')
    const machine = page.getByRole('article', { name: `studio-${viewport.name}` })
    await expect(machine).toContainText('Online')
    await expect(machine.getByRole('list', { name: 'Worker presets' })).toContainText('Default')

    // A preset of their own; a refusal first.
    await machine.getByRole('button', { name: 'Add a preset' }).click()
    await machine.getByLabel('Id').fill('Careful One')
    await machine.getByLabel('Label').fill('Careful, on Opus')
    await machine.getByLabel('Model').fill('opus')
    await machine.getByRole('button', { name: 'Add preset' }).click()
    await expect(machine.getByRole('alert').filter({ hasText: 'lower-case' })).toBeVisible()
    await machine.getByLabel('Id').fill('careful')
    await machine.getByRole('button', { name: 'Add preset' }).click()
    await expect(machine.getByRole('list', { name: 'Worker presets' })).toContainText('Careful, on Opus')
    await expectAccessible(page)
    await shoot(page, 'machines-3-presets')

    // The runner's disconnect revokes it: its heartbeat is refused, and it leaves the list.
    expect((await page.request.post('/api/v1/runner/disconnect', { headers: { authorization: `Bearer ${token}` } })).status()).toBe(200)
    expect((await page.request.post('/api/v1/runner/heartbeat', { headers: { authorization: `Bearer ${token}` }, data: {} })).status()).toBe(401)
    await page.reload()
    await expect(page.getByText('None connected yet.')).toBeVisible()
  })
