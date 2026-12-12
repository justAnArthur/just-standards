import { afterAll, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import crawlableLinks, { uncrawlable } from './check.ts'

const good = site({
  '/': html(
    '<title>Acme</title>',
    '<nav><a href="/fleet">Fleet</a><a href="./prices">Prices</a><a href="/fleet" onclick="track()">Fleet</a></nav><a id="top"></a><a role="button">Menu</a><a href="mailto:a@b.sk">Mail</a>',
  ),
  '/fleet': html('<title>Fleet</title>', '<a href="/">Home</a><svg><use href="#icon"/></svg><link rel="icon" href="/favicon.ico">'),
})
// the cheapest hacks: links a single-page app's router follows, which no crawler does
const scripted = site({
  '/': html(
    '<title>Acme</title>',
    `<nav><a onclick="goto('/fleet')">Fleet</a><span href="/prices">Prices</span><a href="javascript:goTo('contact')">Contact</a></nav>`,
  ),
})
afterAll(() => [good, scripted].forEach(s => s.server.stop(true)))

test('anchors with web addresses pass; buttons, fragment targets and mailto are no links to judge', async () => {
  expect(await crawlableLinks(good.ctx())).toEqual({ state: 'pass', evidence: 'every link is an <a href> with a web address (2 pages)' })
})

test('junk: onclick links, href on a span and javascript: hrefs fail', async () => {
  const outcome = await crawlableLinks(scripted.ctx())
  expect(outcome.state).toBe('fail')
  expect(
    await uncrawlable(
      `<a onclick="goto('/fleet')">Fleet</a><span href="/prices">Prices</span><a href="javascript:goTo('contact')">x</a><a routerLink="/x">x</a>`,
      'https://a.sk/',
    ),
  ).toEqual([
    `<a onclick="goto('/fleet')"> has no href: a script makes it a link`,
    '<span href="/prices">: href on a <span> is a link only a script follows',
    `<a href="javascript:goTo('contact')">: a javascript: href is no address to crawl`,
    '<a routerlink="/x"> has no href: a script makes it a link',
  ])
})
