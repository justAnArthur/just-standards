import { describe, expect, test } from 'bun:test'
import { anchorsOf } from 'just-standards/sdk/site'
import { html, site } from 'just-standards/sdk/testing/web'
import contactReachable, { problemsOf } from './check.ts'
import { pictureAddresses, samplePhone, samplePhones } from './sample.ts'

const phonesIn = async (body: string) => samplePhones(html('', body, 'sk'), await anchorsOf(html('', body)))
const addressesIn = (body: string) => pictureAddresses(html('', body))

describe('sample phone numbers', () => {
  test("a template's numbers", () => {
    for (const number of [
      '+421 912 345 678',
      'tel:+421912345678',
      '00421 912 345 678',
      '+420 123 456 789',
      '+1 123 456 7890',
      '+49 123 456789',
      '+421 000 000 000',
    ])
      expect(`${number}: ${samplePhone(number)}`).toBe(`${number}: true`)
    for (const number of ['912 345 678', '0912 345 678', '123 456 789']) expect(`${number}: ${samplePhone(number, 'sk-SK')}`).toBe(`${number}: true`)
  })
  test("numbers that can be someone's: digits in order in a real area, and the ones businesses choose", () => {
    for (const number of [
      '+48 12 345 67 89',
      '+34 912 345 678',
      '+420 234 567 891',
      '+421 2 3456 7890',
      '+1 345 678 9012',
      '+49 89 12345678',
      '+420 777 777 777',
      '+421 800 000 000',
      '1-888-888-8888',
      '0800 123 456',
      '+421 850 123 456',
      '+45 12 34 56 78',
      '+852 2345 6789',
    ])
      expect(`${number}: ${samplePhone(number, 'en')}`).toBe(`${number}: false`)
    // without its country code a number is judged only where the language says the country
    expect(samplePhone('12 345 67 89', 'pl')).toBe(false)
    expect(samplePhone('0800 000 000', 'sk')).toBe(false)
  })
  test('written as the contact: linked, with its country code, or after a phone label', async () => {
    expect(await phonesIn('<footer><a href="tel:+421912345678">+421 912 345 678</a></footer>')).toEqual(['tel:+421912345678'])
    expect(await phonesIn('<p>Zavolajte +421 912 345 678</p>')).toEqual(['+421 912 345 678'])
    expect(await phonesIn('<dl><dt>Tel.:</dt><dd>912 345 678</dd></dl>')).toEqual(['912 345 678'])
  })
  test('an example of how to write one, a form field, and another kind of number are no contact', async () => {
    for (const body of [
      '<form><p>+421 912 345 678</p><input placeholder="912 345 678"></form><label>Phone 912 345 678</label>',
      '<p>Číslo zadajte v tvare +421 912 345 678.</p>',
      '<p>Číslo píšte v medzinárodnom tvare, teda +421 912 345 678</p>',
      '<p>+421 912 345 678 (príklad)</p>',
      '<p>Enter your number like this: +1 123 456 7890</p>',
      '<table><tr><td>phone_number</td><td>+421912345678</td></tr></table>',
      '<p>Write your phone as +421912345678, without spaces</p>',
      '<p>Zadajte telefón takto: +421 912 345 678</p>',
      '<p>IČO: 123 456 789</p><p>Objednávka 912345678</p><p>EAN: 00421912345678</p>',
    ])
      expect(`${body}: ${await phonesIn(body)}`).toBe(`${body}: `)
  })
})

describe('e-mail addresses whose @ is a picture', () => {
  test('an icon or an image between the name and the domain', async () => {
    expect(await addressesIn('<li>obchod<i class="fas fa-at"></i>acme.sk</li>')).toEqual(['obchod[picture]acme.sk'])
    expect(await addressesIn('<p>jan.novak<img src="/img/zavinac.png" alt="">mail.acme.sk, 010 01 Žilina</p>')).toEqual(['jan.novak[picture]mail.acme.sk'])
    expect(await addressesIn('<p>info <span class="icon-at" aria-hidden="true"></span> acme.com</p>')).toEqual(['info[picture]acme.com'])
    expect(await addressesIn('<a href="mailto:info@acme.com">info<svg class="bi bi-at"><path d="M0 0"/></svg>acme.com</a>')).toEqual(['info[picture]acme.com'])
  })
  test('an address that copies whole, and icons beside other text, are fine', async () => {
    for (const body of [
      '<i class="fas fa-at"></i> info@acme.sk',
      'E-mail<i class="fas fa-at"></i>peter.novak@acme.sk',
      'info<img src="at.png" alt="@">acme.sk',
      'info<i class="fa-at">@</i>acme.sk',
      'info<i class="fa-at"></i><span>@</span>acme.sk',
      'Follow us <i class="fas fa-at"></i> acme.com',
      'Web<i class="fas fa-at"></i>acme.com',
      'info<span class="at-home"></span> about acme.com',
      'Visit<i class="fa-globe"></i>acme.com',
      'info(at)acme.sk',
      'Kontakt<span class="fi fi-at"></span>acme.at',
      'Rakúsko<img src="/img/at.png" alt="">acme.at',
      'Kontakt <span class="icon icon-at"></span> acme.at',
      'Support <img src="/flags/at.svg" alt="Austria"> acme.at',
      'Österreich<img src="/img/flag-at.png" alt="">acme.at',
    ])
      expect(`${body} → ${await addressesIn(`<p>${body}</p>`)}`).toBe(`${body} → `)
  })
})

test("junk: a footer with a template's number and an address that can't be copied fails, by page", async () => {
  const junk = site({
    '/': html('', '<footer><a href="mailto:info@acme.sk">E-mail</a> <a href="tel:+421912345678">+421 912 345 678</a></footer>'),
    '/kontakt': html('', '<p>obchod<i class="fas fa-at"></i>acme.sk</p><footer><a href="mailto:info@acme.sk">E-mail</a></footer>'),
  })
  try {
    const outcome = await contactReachable(junk.ctx())
    expect(outcome.state).toBe('fail')
    expect(outcome.evidence).toContain(`/: "tel:+421912345678" is a template's sample number`)
    expect(outcome.evidence).toContain('/kontakt: the @ of the e-mail "obchod[picture]acme.sk" is a picture')
  } finally {
    junk.server.stop(true)
  }
})

test('a sample number is named once, not also as a number without a link', async () => {
  expect(await problemsOf(html('', '<footer><a href="/kontakt">Kontakt</a><p>Tel.: +421 912 345 678</p></footer>'))).toEqual([
    `"+421 912 345 678" is a template's sample number, not a phone anyone answers`,
  ])
})
