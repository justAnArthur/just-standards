import { afterAll, describe, expect, test } from 'bun:test'
import { html, site } from 'just-standards/sdk/testing/web'
import htmlLang from './check.ts'
import { manualOf } from '../../manual.ts'

const slovak =
  '<h1>Požičovňa áut</h1><p>Sme požičovňa áut v Bratislave a na letisku. Ponúkame autá pre rodiny aj firmy, ktoré sa dajú vyzdvihnúť už ráno. Ceny sú bez skrytých poplatkov a pri dlhšom prenájme máme zľavy. Môžete si vybrať auto, ktoré vám vyhovuje, alebo nám zavolajte a poradíme vám, ako je to s poistením a so zálohou.</p>'
const english =
  '<h1>Car rental</h1><p>We are a car rental in Bratislava and at the airport. We offer cars for families and for companies, with no hidden fees. You can pick up your car in the morning, and our team will help you with the insurance and the deposit. All of our cars are new, and you can book them online with your card.</p>'

// short Bokmål, whose common words are mostly Danish ones
const norwegian =
  '<h1>Bilutleie</h1><p>Vi er et bilutleiefirma i Oslo og på flyplassen. Vi tilbyr biler for familier og for bedrifter, og det er ingen skjulte gebyrer. Du kan hente bilen om morgenen, og vi hjelper deg med forsikring og depositum. Alle bilene er nye, og du kan bestille dem på nett.</p>'
const nordic = site({ '/': html('', norwegian, 'nb'), '/no': html('', norwegian, 'no'), '/da': html('', norwegian, 'da') })

test('a short Norwegian page declared nb, no or da passes: the detector does not tell them apart', async () => {
  expect(await htmlLang(nordic.ctx())).toMatchObject({ state: 'pass' })
})

const good = site({ '/': html('', slovak, 'sk'), '/en': html('', english, 'en'), '/kontakt': html('', '<h1>Kontakt</h1>', 'sk-SK') })
const junk = site({ '/': html('', slovak, 'en'), '/a': html('', english, 'xx'), '/b': html('', english, 'sk_SK') })
const homeOnly = site({ '/': html('', slovak, 'sk'), '/o-nas': html('', slovak, 'en') })
afterAll(() => [good, junk, homeOnly, nordic].forEach(s => s.server.stop(true)))

test('each page names a real language and its copy is in it', async () => {
  expect(await htmlLang(good.ctx())).toMatchObject({ state: 'pass', evidence: expect.stringContaining('sk ×2, en ×1') })
})

test('junk: lang="en" on a Slovak page, a made-up tag and the og:locale spelling fail', async () => {
  const outcome = await htmlLang(junk.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).toContain('/: lang="en", but the copy reads as Slovak (sk)')
  expect(outcome.evidence).toContain('/a: lang="xx" is not a language tag')
  expect(outcome.evidence).toContain('/b: lang="sk_SK" is not a language tag (write sk-SK)')
})

test('junk: a right lang on the home page alone fails on the inner page', async () => {
  expect(await htmlLang(homeOnly.ctx())).toMatchObject({ state: 'fail', evidence: expect.stringContaining('/o-nas: lang="en"') })
})

// a Slovak fleet list: model names, short specs, and `od … €` (from) on every car
const fleet = `<h1>Vozový park</h1>${Array.from({ length: 12 }, (_, i) => `<p>Škoda Octavia ${i} · 5 miest · manuál · od ${30 + i} € na deň · do 2 kufrov</p>`).join('')}`
const polish =
  '<h1>Wypożyczalnia samochodów</h1><p>Jesteśmy wypożyczalnią samochodów w Krakowie. Oferujemy auta dla rodzin i firm, które można odebrać już rano. Ceny są bez ukrytych opłat, a przy dłuższym wynajmie także rabaty. Możesz wybrać auto, które ci odpowiada, lub zadzwonić do nas, jak jest z ubezpieczeniem. Tylko u nas jest też obsługa przez całą dobę, czy to w dzień, czy w nocy.</p>'
const slavic = site({ '/vozovy-park': html('', fleet, 'sk'), '/pl': html('', polish, 'sk') })
afterAll(() => slavic.server.stop(true))

test("a Slovak price list's `od … €` doesn't read as Polish; a Polish page declared sk still fails", async () => {
  const outcome = await htmlLang(slavic.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).not.toContain('/vozovy-park')
  expect(outcome.evidence).toContain('/pl: lang="sk", but the copy reads as Polish (pl)')
})

// a Slovak portal's menu: short headings full of `a`, `o`, `na`, `e-`, words Portuguese shares
const menu =
  '<nav>Úvod O portáli Pomoc Kontakt Zmena kontrastu Vyhľadať Titulná stránka Katalóg služieb Zvoľte poskytovateľa služby Ako začať Na stiahnutie Životné situácie Otázky a odpovede Všeobecná agenda Nájsť službu Vybrané e-služby Návody Sprievodca Tlač obsahu O portáli Tlačivá Slovník Inštitúcie Metodické usmernenia Úložisko formulárov Sťažnosti a petície Vyhlásenie o cookies Osobitné postupy Zverejnené služby Mapa stránok Aktuality o portáli a o službách na stiahnutie</nav>'
const portuguese =
  '<h1>Aluguer de carros</h1><p>Somos uma empresa de aluguer de carros em Lisboa. Os nossos carros estão disponíveis para famílias e empresas, com seguro incluído e sem custos escondidos. Pode levantar o carro no aeroporto ou na cidade, e também devolver pela manhã. Para mais informações, contacte-nos: não há reservas mínimas e os preços das viagens longas são mais baixos.</p>'
const romance = site({ '/sluzby': html('', menu, 'sk'), '/pt': html('', portuguese, 'sk') })
afterAll(() => romance.server.stop(true))

test("a Slovak menu's `a`, `o`, `na` don't read as Portuguese; a Portuguese page declared sk still fails", async () => {
  const outcome = await htmlLang(romance.ctx())
  expect(outcome.state).toBe('fail')
  expect(outcome.evidence).not.toContain('/sluzby')
  expect(outcome.evidence).toContain('/pt: lang="sk", but the copy reads as Portuguese (pt)')
})

// europcar.sk's fleet page: Slovak menus, headings and listings under a long English SEO passage
const seo = `<p>${'Hire a car or a van from any one of our rental locations. With over 60 years of experience in the industry, you can be sure that whether you are looking for a family car, a sedan or a prestige car for your business or leisure trips, we have the vehicle to meet your needs, and you can book it online now. '}</p>`
const listing = `<h1>Vozový park</h1>${Array.from({ length: 8 }, (_, i) => `<p>Škoda Octavia ${i} · Nižšia stredná trieda · Manuálna prevodovka · Klimatizácia · Objednať teraz</p>`).join('')}`
// a short English sentence on a Slovak page: Language of Parts (3.1.2), not the page's language
const aside = `${slovak}<p lang="en">We also speak English: call us and we will help you with your booking.</p>`
const passages = site({
  '/fleetguide': html('', `${menu}${listing}${seo}`, 'sk'),
  '/o-nas': html('', aside, 'sk'),
})
const chrome = site({ '/en': html('', `${menu}${english}${english}`, 'sk') })
afterAll(() => [passages, chrome].forEach(s => s.server.stop(true)))

test("a Slovak page under an English passage of about its own length is an error: the check can't tell which it uses most", async () => {
  const outcome = await htmlLang(passages.ctx())
  expect(outcome.state).toBe('error')
  expect(outcome.evidence).toContain("can't tell which language the page uses most on /fleetguide")
  expect(outcome.evidence).not.toContain('/o-nas')
})

test("junk: an English page in Slovak chrome (a menu full of č and ž) still fails: letters don't count, only common words", async () => {
  expect(await htmlLang(chrome.ctx())).toMatchObject({
    state: 'fail',
    evidence: expect.stringContaining('/en: lang="sk", but the copy reads as English (en)'),
  })
})

// two Slovak sentences, then English prose that repeats its words: the detector, which counts a word at most 3 times,
// still picks Slovak, but English writes about three times as many of the page's common words
const mostlyEnglish = `${slovak}<p>${'The car and the van and the bus. '.repeat(12)}</p>`
const narrow = site({ '/': html('', mostlyEnglish, 'sk') })
afterAll(() => narrow.server.stop(true))

test('a page whose declared language narrowly wins the detector is still weighed: English writing over twice as much fails', async () => {
  expect(await htmlLang(narrow.ctx())).toMatchObject({ state: 'fail', evidence: expect.stringContaining('/: lang="sk", but the copy reads as English (en)') })
})

describe('manual', () => {
  test('a met result says a close neighbour of the declared language is left to a person', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('Czech declared sk')]))
  })
  test('a met result still lists what a person checks: carry their own lang', async () => {
    expect(await manualOf(import.meta.dir)).toEqual(expect.arrayContaining([expect.stringContaining('carry their own lang')]))
  })
})

// Mandarin by its registry subtag: an individual language of the zh macrolanguage, a language tag of its own
const mandarin = site({ '/': html('', '<h1>欢迎</h1>', 'cmn-Hans'), '/sw': html('', '<h1>Karibu</h1>', 'swh') })
afterAll(() => mandarin.server.stop(true))

test('lang="cmn-Hans" and lang="swh" are language tags: registry subtags of macrolanguages', async () => {
  expect(await htmlLang(mandarin.ctx())).toMatchObject({ state: 'pass' })
})
