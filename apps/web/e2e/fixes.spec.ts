import { expect, type Page, test } from '@playwright/test'
import { expectAccessible, shoot, signIn } from './helpers.ts'

// The runner is played through its API: the page starts a fix, the "runner" claims it and reports Claude Code's lines.
test.skip(!!process.env.E2E_BASE_URL, 'needs the GitHub stub and the fake executor')

const step = (page: Page, title: RegExp) => page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: title }) })

/** A business with one repo and its site on four packs, checked once. */
async function checkedBusiness(page: Page, org: string) {
  await page.goto('/onboarding/repos')
  const picker = page.getByRole('region', { name: `@${org}` })
  await picker.getByRole('checkbox', { name: `${org}/${org}-www` }).click()
  await picker.getByRole('button', { name: 'Save and continue' }).click()
  const standards = step(page, /Pick standards/)
  await standards.getByRole('checkbox', { name: 'Every pack' }).click()
  await standards.getByRole('checkbox', { name: 'Brand', exact: true }).click()
  await standards.getByRole('checkbox', { name: 'SEO', exact: true }).click()
  // Enough items that the made-up results fail some, whatever the org's name.
  await standards.getByRole('checkbox', { name: 'Performance', exact: true }).click()
  await standards.getByRole('checkbox', { name: 'Content', exact: true }).click()
  await standards.getByRole('button', { name: 'Save and continue' }).click()
  const details = step(page, /Assets: websites and standards/)
  await details.getByRole('button', { name: `${org}.sk` }).click()
  await details.getByRole('button', { name: 'Add website' }).click()
  await expect(details.getByRole('list', { name: `Websites of ${org}-www` })).toBeVisible()
  await details.getByRole('button', { name: 'Continue' }).click()
  await step(page, /First run/)
    .getByRole('button', { name: 'Run checks' })
    .click()
  await expect(page.getByTestId('run-status')).toContainText('Checked', { timeout: 30_000 })
}

/** Pairs a machine the way the runner does, approved on the pairing page; it beats with a checkout of the repo. */
async function pairedMachine(page: Page, name: string, repo: string) {
  const start = await page.request.post('/api/v1/pair/start', { data: { name, platform: 'darwin' } })
  const { deviceCode, userCode } = await start.json()
  await page.goto(`/machines/pair?code=${userCode}`)
  await page.getByLabel('Type the code your terminal shows').fill(userCode)
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('status')).toContainText('Connected')
  const { token } = await (await page.request.post('/api/v1/pair/poll', { data: { deviceCode } })).json()
  const headers = { authorization: `Bearer ${token}` }
  const beat = await page.request.post('/api/v1/runner/heartbeat', {
    headers,
    data: {
      version: '0.2.0',
      platform: 'darwin',
      profiles: [{ configDir: '~/.claude', label: 'default', signedIn: true }],
      checkouts: [{ repo, path: `~/Projects/${repo}` }],
    },
  })
  expect(beat.status()).toBe(200)
  return headers
}

const line = (kind: string, value: object) => ({ kind, line: JSON.stringify(value) })

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const)
  test(`a fix from a failing cell runs on a machine, asks, and ends in a PR, on ${viewport.name}`, async ({ page, baseURL }, info) => {
    test.setTimeout(120_000)
    const org = `fixes${viewport.name}`
    await page.setViewportSize(viewport)
    await signIn(page, baseURL, info, `${org}-owner`, `gho_${org}`)

    // Without a machine, Fix says what to do.
    await checkedBusiness(page, org)
    const business = new URL(page.url()).pathname
    const failing = page.getByRole('button', { name: /: Fail$/ }).first()
    const title = (await failing.getAttribute('aria-label'))!.replace(/: Fail$/, '')
    await failing.click()
    const cellPane = page.getByRole('dialog')
    await expect(cellPane.getByRole('button', { name: /^Fix with/ })).toBeDisabled()
    const cellUrl = page.url()

    const runner = await pairedMachine(page, `studio-${viewport.name}`, `${org}/${org}-www`)
    await page.goto(cellUrl)
    await page
      .getByRole('dialog')
      .getByRole('button', { name: `Fix with default@studio-${viewport.name}` })
      .click()
    await expect(page).toHaveURL(/run=/)
    const pane = page.getByRole('dialog', { name: /^Fix of / })
    await expect(pane.getByText(`Waiting for studio-${viewport.name} to pick it up`)).toBeVisible()

    // The runner claims it: the job names the asset, the items and the preset.
    const claimed = await page.request.post('/api/v1/runner/jobs/claim', { headers: runner })
    expect(claimed.status()).toBe(200)
    const { job } = await claimed.json()
    expect(job).toMatchObject({ repo: `${org}/${org}-www`, worker: { id: 'default', permission_mode: 'acceptEdits' } })
    expect((await page.request.post('/api/v1/runner/jobs/claim', { headers: runner })).status()).toBe(204)
    const report = (lines: object[], extra: object = {}) =>
      page.request.post(`/api/v1/runner/jobs/${job.id}/report`, { headers: runner, data: { lines, ...extra } })

    // Claude Code works, then asks to run a command: the pane asks the person.
    await report([
      { kind: 'check', line: `${job.items[0]} on ${job.asset}: fail, made up` },
      line('run', { type: 'run', event: 'started', run: { id: 'r1', state: 'running', branch: `standards/${job.asset}` } }),
      line('claude', {
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: 'Reading the layout first.' },
            { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'app/layout.tsx' } },
          ],
        },
      }),
      line('claude', { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'export default function Layout() {}' }] } }),
      line('claude', { type: 'control_request', request_id: 'req_1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'bun test' } } }),
    ])
    const asks = pane.getByRole('region', { name: 'Asks to use a tool' })
    await expect(asks).toContainText('bun test', { timeout: 10_000 })
    await expectAccessible(page)
    await shoot(page, 'fixes-1-asks')
    await asks.getByRole('button', { name: 'Allow' }).click()
    await expect(asks).toBeHidden()

    // The runner gets the answer with its next report, with the input to run.
    expect(await (await report([])).json()).toEqual({ stop: false, answers: [{ requestId: 'req_1', behavior: 'allow', input: { command: 'bun test' } }] })
    // It comes again until the runner says it applied it.
    expect((await (await report([])).json()).answers).toHaveLength(1)
    expect((await (await report([], { acked: ['req_1'] })).json()).answers).toEqual([])

    // It ends: reviewed, with a PR and the worker's note.
    const pr = { url: `https://github.com/${org}/${org}-www/pull/7`, number: 7, state: 'open' }
    // The commit the review accepted is the PR's head on the GitHub stand-in.
    const review = {
      attempt: 1,
      verdict: 'accept',
      model: 'claude-opus-5-5',
      sha: 'feedface'.repeat(5),
      reasons: [{ rule: 'titles', why: 'The title is set on every page.' }],
    }
    await report([
      line('review', { type: 'review', review: review }),
      line('run', {
        type: 'run',
        event: 'finished',
        run: {
          id: 'r1',
          state: 'done',
          outcome: 'accepted',
          pr,
          reviews: [review],
          branch: 'standards/fix',
          summary: 'Set a **title** in the root layout.',
          cost_usd: 0.42,
          review_cost_usd: 0.1,
        },
      }),
    ])
    const ended = pane.getByRole('region', { name: 'How it ended' })
    await expect(ended).toContainText('Accepted', { timeout: 10_000 })
    // Its pull request, as GitHub has it now.
    await expect(pane.getByRole('region', { name: 'Pull request' }).getByRole('link', { name: 'Open on GitHub' })).toHaveAttribute('href', pr.url)
    await expect(ended).toContainText('The title is set on every page.')
    await expect(ended).toContainText('Cost $0.52')
    await expectAccessible(page)
    await shoot(page, 'fixes-2-done')
    // A report after the end is refused: the runner stops.
    expect((await report([])).status()).toBe(409)

    // Merge: the person's approval of the head the review accepted, merged by the GitHub App.
    const pull = pane.getByRole('region', { name: 'Pull request' })
    await expect(pull).toContainText('Merging is your approval of this exact commit')
    await expect(pull.getByText('build')).toBeVisible()
    await expectAccessible(page)
    await shoot(page, 'fixes-3-pr')
    await pull.getByRole('button', { name: 'Squash and merge' }).click()
    await expect(pull.getByText(/^Merged\./)).toBeVisible({ timeout: 10_000 })
    await expect(pull.getByRole('list', { name: 'Approvals' })).toContainText(`${org}-owner approved feedfac: merged`)
    await shoot(page, 'fixes-4-merged')

    // Back to the cell, from the run.
    await pane.getByRole('link', { name: 'Back to the cell' }).click()
    await expect(page.getByRole('dialog', { name: new RegExp(`^${title} on `) })).toBeVisible()
    // Merged, not yet deployed and checked: the cell stays failing until its next check.
    await page.goto(business)
    await expect(page.getByRole('button', { name: `${title}: Fail` }).first()).toBeVisible()
  })
