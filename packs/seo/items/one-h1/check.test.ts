import { afterAll, expect, test } from 'bun:test'
import { Item, type LoadedItem, runCheck } from 'just-standards/sdk'
import { html, site } from 'just-standards/sdk/testing/web'

const item = Item.parse(Bun.YAML.parse(await Bun.file(`${import.meta.dir}/item.yml`).text())) as LoadedItem
const page = (body: string) => html('<title>Acme</title>', body)

const good = site({ '/': page('<h1>Car and van hire</h1><p>Hire by the day.</p>'), '/vans': page('<header>Acme</header><h1>Vans</h1>') })
const empty = site({ '/': page('<h1>Car and van hire</h1>'), '/vans': page('<h1> </h1><div class="title">Vans</div>') })
const hidden = site({ '/': page('<h1>Car and van hire</h1>'), '/vans': page('<h1 hidden>Vans for hire</h1><div class="title">Our fleet</div>') })
const counted = site({ '/': page('<h1>Car and van hire</h1>'), '/cars': page('<h1>Cars</h1><h1>More</h1>'), '/none': page('<h2>None</h2>') })
afterAll(() => [good, empty, hidden, counted].forEach(s => s.server.stop(true)))

const check = (s: ReturnType<typeof site>) => runCheck({ ...s.ctx(), item })

test('one h1 a visitor reads passes', async () => {
  expect((await check(good)).state).toBe('pass')
})

test('junk: an empty h1 beside the visible heading fails', async () => {
  expect(await check(empty)).toMatchObject({ state: 'fail', evidence: expect.stringContaining('/vans: h1 is missing') })
})

test('junk: a hidden h1 fails', async () => {
  expect(await check(hidden)).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining(`/vans: h1 "Vans for hire" isn't written in the page's visible text`),
  })
})

test('none and two both fail', async () => {
  const outcome = await check(counted)
  expect(outcome.evidence).toContain('/cars: 2 h1, expected at most 1')
  expect(outcome.evidence).toContain('/none: 0 h1, expected at least 1')
})
