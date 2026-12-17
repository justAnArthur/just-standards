import { describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import noPlaceholder, { leftovers } from './check.ts'

const WP = '<link rel="stylesheet" href="/wp-content/themes/acme/style.css">'

describe("junk: a site still showing WordPress's sample content", () => {
  test('the default tagline in the title, the description or the header, in several languages', async () => {
    expect(
      await leftovers(
        html('<title>Acme - Len ďalšia WordPress stránka</title><meta name="description" content="Len ďalšia WordPress stránka">', '<h1>Acme</h1>'),
      ),
    ).toEqual(['WordPress\'s default tagline "Len ďalšia WordPress stránka"'])
    expect(await leftovers(html('<title>Acme &#8211; Just another WordPress site</title>', '<h1>Acme</h1>'))).toEqual([
      'WordPress\'s default tagline "Just another WordPress site"',
    ])
    for (const tagline of ['Další web používající WordPress', 'Eine weitere WordPress-Website', 'Egy újabb WordPress honlap', 'Ещё один сайт на WordPress'])
      expect(await leftovers(html('', `<h1>Acme</h1><p class="site-description">${tagline}</p>`))).toEqual([`WordPress's default tagline "${tagline}"`])
  })

  test('the first post, by its title and address, and by its text', async () => {
    expect(
      await leftovers(
        html(
          WP,
          '<h2><a href="/2022/04/27/ahoj-svet/">Ahoj svet!</a></h2><p>Vitajte vo WordPress. Toto je váš prvý článok. Upravte ho alebo zmažte a začnite písať!</p>',
        ),
      ),
    ).toEqual(['WordPress\'s sample text "Vitajte vo WordPress. Toto je váš prvý článok. Upravte ho a…"', 'WordPress\'s sample post "Ahoj svet!"'])
    expect(await leftovers(html(WP, '<a href="https://acme.example/?p=1">Bonjour tout le monde&nbsp;!</a>'))).toEqual([
      'WordPress\'s sample post "Bonjour tout le monde !"',
    ])
    expect(await leftovers(html(WP, '<a href="/%D0%BF%D1%80%D0%B8%D0%B2%D0%B5%D1%82-%D0%BC%D0%B8%D1%80/">Привет, мир!</a>'))).toHaveLength(1)
  })

  test('the sample page fails the site, naming it', async () => {
    const sample = site({
      '/': html('', '<h1>Acme</h1><p>Rent a car.</p>'),
      '/sample-page': html('', '<h1>About</h1><p>This is an example page. It&#8217;s different from a blog post because it will stay in one place.</p>'),
    })
    try {
      const outcome = await noPlaceholder(sample.ctx())
      expect(outcome.state).toBe('fail')
      expect(outcome.evidence).toContain(`/sample-page: WordPress's sample text`)
    } finally {
      sample.server.stop(true)
    }
  })
})

test('what only looks like sample content is left alone: prose about WordPress, a greeting, another post', async () => {
  const body = [
    '<p>Nous avons livré un site utilisant WordPress en trois semaines.</p>',
    '<p>Why "Just another WordPress site" hurts your search results, and how to change it.</p>',
    '<h1>Ciao mondo!</h1>',
    '<a href="/blog/ciao-mondo/">Ciao mondo!</a>',
    '<a href="/o-nas/">Ahoj svet!</a>',
    '<a href="/blog/hello-world-in-rust/">Hello world in Rust</a>',
    '<p>Welcome to WordPress training. This is your first post-graduate course.</p>',
  ].join('')
  expect(await leftovers(html('<title>WordPress hosting – fast and safe</title>', body))).toEqual([])
})
