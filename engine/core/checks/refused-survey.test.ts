// The checks of one run share the survey of a site's pages: what one of them is refused is not another's.
import { afterAll, expect, test } from 'bun:test'
import facts from '../../../packs/content/items/facts/check.ts'
import hoursCurrent from '../../../packs/local-business/items/hours-current/check.ts'
import { html, site } from 'just-standards/sdk/testing/web'
import { inRun } from './index.ts'

const fixture = site({
  '/': html('<script type="application/ld+json">{"@type":"AutoRental","name":"Acme"}</script>', '<a href="/oeffnungszeiten">Öffnungszeiten</a>'),
  '/oeffnungszeiten': () => new Response('no', { status: 403 }),
})
afterAll(() => fixture.server.stop(true))

test('a page hours-current was refused does not change what content/facts says', async () => {
  const alone = await inRun(() => facts(fixture.ctx()))
  expect(alone.state).toBe('fail')
  const beside = await inRun(async () => {
    expect(await hoursCurrent(fixture.ctx())).toMatchObject({ state: 'error', reason: 'refused' })
    return facts(fixture.ctx())
  })
  expect(beside).toEqual(alone)
})
