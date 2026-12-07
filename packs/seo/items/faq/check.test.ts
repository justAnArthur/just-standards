import { afterAll, expect, test } from 'bun:test'
import { Item, type LoadedItem, runCheck } from 'just-standards/sdk'
import { html, site } from 'just-standards/sdk/testing/web'

const item = Item.parse(Bun.YAML.parse(await Bun.file(`${import.meta.dir}/item.yml`).text())) as LoadedItem
const ld = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`
const faq = (...pairs: [string, string][]) => ({
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: pairs.map(([name, text]) => ({ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } })),
})
const deposit: [string, string] = ['Do I pay a deposit?', 'Members pay no deposit; everyone else leaves <b>200 €</b> on a card.']
const cancel: [string, string] = ['Can I cancel?', 'Yes, free of charge up to 24 hours before the pick-up.']
const shown = (...pairs: [string, string][]) => pairs.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')

const good = site({ '/': html('<title>Acme</title>'), '/faq': html(ld(faq(deposit, cancel)), shown(deposit, cancel)) })
const hiddenAnswer = site({
  '/': html('<title>Acme</title>'),
  // the questions are on the page; the answers only in the markup
  '/faq': html(ld(faq(deposit, cancel)), `<h2>${deposit[0]}</h2><h2>${cancel[0]}</h2>`),
})
const empty = site({ '/': html('<title>Acme</title>'), '/faq': html(ld({ '@type': 'FAQPage' }), shown(deposit)) })
const none = site({ '/': html('<title>Acme</title>'), '/fleet': html('<title>Fleet</title>') })
afterAll(() => [good, hiddenAnswer, empty, none].forEach(s => s.server.stop(true)))

const check = (s: ReturnType<typeof site>) => runCheck({ ...s.ctx(), item })

test('questions and answers written on the page pass, answers with markup included', async () => {
  expect((await check(good)).state).toBe('pass')
})

test('junk: FAQPage answers that are only in the markup fail', async () => {
  const outcome = await check(hiddenAnswer)
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain(
    `/faq: Question acceptedAnswer "Members pay no deposit; everyone else leaves 200 € on a card" isn't written in the page's visible text`,
  )
})

test('junk: an empty FAQPage fails', async () => {
  expect((await check(empty)).evidence).toContain('/faq: FAQPage JSON-LD has no mainEntity')
})

test('a site without FAQ markup is not held to it', async () => {
  expect((await check(none)).state).toBe('pass')
})
