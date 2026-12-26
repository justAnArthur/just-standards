import { afterAll, describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import noPlaceholder, { leftovers } from './check.ts'

describe('leftovers', () => {
  test('finds filler, to-dos, templates, code values and unfinished sections in visible text', async () => {
    const body = [
      '<p>Lorem ipsum dolor sit amet, consectetur.</p>',
      '<h2>TODO: write the intro</h2>',
      '<p>Hello {{ user.name }}</p><p>Ahoj {firstName}</p>',
      '<span>Cena: <!-- -->NaN<!-- --> €</span><span>undefined</span>',
      '<section><h2>Coming soon</h2></section>',
      '<a href="/vozidla/undefined">Detail</a>',
    ].join('')
    const found = await leftovers(html('', body))
    expect(found).toEqual([
      'filler text "Lorem ipsum dolor sit amet, consectetur."',
      'a to-do "TODO: write the intro"',
      'an unfilled template "Hello {{ user.name }}"',
      'an unfilled template "Ahoj {firstName}"',
      'a value rendered as text "NaN"',
      'a value rendered as text "undefined"',
      'an unfinished section "Coming soon"',
      'a URL built from a missing value "/vozidla/undefined"',
    ])
  })

  test('leaves alone what only looks like one: scripts, code samples, prose, JSON-LD', async () => {
    const body = [
      '<script>if (x === undefined) render("{{x}}")</script>',
      '<script type="application/ld+json">{"price": null}</script>',
      '<pre><code>const name = `${first}`; {props}</code></pre>',
      '<p>The contract is null and void. Nancy said "todo bien".</p>',
      '<p>Our new branch opens soon — and much more is coming soon to all of our rental locations across the country this winter.</p>',
      '<a href="/nullarbor">Nullarbor</a>',
    ].join('')
    expect(await leftovers(html('<title>{{ignored in head}}</title>', body))).toEqual([])
  })

  // seen on a real page, 2026-12-25: a list of what an account does names what isn't there yet
  test('a named thing that is not there yet is an announcement; a page, a section or nothing named is unfinished', async () => {
    for (const said of [
      'Pripravujeme: opravy ako pull requesty.',
      'Coming soon: fixes as pull requests',
      'Demnächst: Prüfungen auf jeder Vorschau',
      'Coming soon: page speed reports',
    ])
      expect(await leftovers(html('', `<ul><li>${said}</li></ul>`))).toEqual([])
    for (const said of [
      'Pripravujeme',
      'Pripravujeme:',
      'Pripravujeme: novú stránku',
      'Pripravujeme: obsah tejto sekcie',
      'Stránku pripravujeme.',
      'Pripravujeme: novú webstránku',
      'Pripravujeme: nový e-shop',
      'Pripravujeme: ďakujeme za trpezlivosť',
      'Demnächst: unsere neue Internetseite',
      'Demnächst: hier entsteht etwas Neues',
      'Kommer snart: vår nya webbplats',
      'Coming soon: watch this space',
      'Coming soon: stay tuned!',
      'Coming soon: this area is under construction',
      'Coming soon: our photo gallery',
      'Coming soon: product descriptions',
      'Coming soon: ... ...',
      'Coming soon: more to come',
      'Coming soon: photo galleries',
      'Demnächst: unser neuer Webshop',
      'Čoskoro k dispozícii: popis produktu',
      'Coming soon: more information',
      'Coming soon: our new website',
      'Coming soon!',
      'Under construction: our web shop',
    ])
      expect({ said, found: await leftovers(html('', `<section><h2>${said}</h2></section>`)) }).toEqual({ said, found: [`an unfinished section "${said}"`] })
  })

  // just-standards.vercel.app/sk, 2026-12-13: "pravidlá, ktoré dovoľujú váš text zobraziť a citovať" is a sentence, not a template
  test('"váš text" in a sentence is prose; the whole text, alone or with its instruction, is a template left in', async () => {
    const prose = [
      'Prečíta pravidlá, ktoré dovoľujú váš text zobraziť a citovať.',
      'Skontrolujeme váš text a obrázky.',
      'Vložte váš text do formulára a my ho preložíme.',
      'Váš text tu zostane uložený aj po odhlásení.',
      'Váš text zde zůstane v bezpečí.',
    ]
    expect(await leftovers(html('', prose.map(line => `<p>${line}</p>`).join('')))).toEqual([])
    const templates = [
      'Váš text',
      'Váš text…',
      'Váš text sem',
      'Napíšte sem váš text',
      'Vložte váš text',
      'Sem napíšte svoj text',
      'Zde napište svůj text',
      'Tu bude váš text',
    ]
    expect(await leftovers(html('', templates.map(line => `<p>${line}</p>`).join('')))).toEqual(templates.map(line => `a template's sample copy "${line}"`))
  })
})

const clean = site({ '/': html('<title>Acme</title>', '<h1>Acme</h1><p>Rent a car from 22 €/day.</p>') })
const dirty = site({ '/': html('', '<h1>Acme</h1>'), '/fleet': html('', '<p>from <!-- -->undefined<!-- --> €/day</p>') })
afterAll(() => [clean, dirty].forEach(s => s.server.stop(true)))

test('passes clean pages, fails a leftover naming its page', async () => {
  expect((await noPlaceholder(clean.ctx())).state).toBe('pass')
  const outcome = await noPlaceholder(dirty.ctx())
  expect(outcome).toEqual({
    state: 'fail',
    evidence: '/fleet: a value rendered as text "undefined" (2 pages checked)',
    pages: [new URL('/fleet', dirty.url).href],
  })
})

describe('junk: what the old dictionary let through', () => {
  test("a template's sample copy, a placeholder image, sample text in the description, and an empty page fail", async () => {
    const page = html(
      '<meta name="description" content="Sample text for the home page">',
      '<h1>Your text here</h1><p>Sample</p><img src="https://placehold.co/600x400" alt="Car"><img src="/img/no-image.png" alt="Lorem ipsum">',
    )
    expect(await leftovers(page)).toEqual([
      'a template\'s sample copy "Your text here"',
      'a template\'s sample copy "Sample"',
      'a template\'s sample copy "Sample text for the home page" in the page description',
      'filler text "Lorem ipsum" in an image text',
      'a placeholder image "placehold.co"',
      'a placeholder image "no-image.png"',
    ])
    expect(await leftovers(html('<title>Acme</title>', '<div id="root"></div>'))).toEqual(['an empty page: no visible text as served'])
  })

  test('a site whose inner page is the theme demo fails', async () => {
    const demo = site({ '/': html('', '<h1>Acme</h1><p>Rent a car.</p>'), '/about': html('', '<h2>Heading goes here</h2><p>John Doe, 123 Main Street</p>') })
    try {
      const outcome = await noPlaceholder(demo.ctx())
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain('/about: a template\'s sample copy "Heading goes here"')
    } finally {
      demo.server.stop(true)
    }
  })
})
