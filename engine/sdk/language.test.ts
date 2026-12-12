import { expect, test } from 'bun:test'
import { detectLanguage } from './language.ts'

// slovensko.sk's service page: a Slovak menu full of `a`, `o`, `na`, `e-`, the short words Portuguese has too
const slovakMenu =
  'Ústredný portál verejnej správy Vstúpiť na nové slovensko.sk Úvod O portáli Pomoc Kontakt English Zmena kontrastu Vyhľadať Titulná stránka Katalóg služieb Zvoľte poskytovateľa služby Ako začať Na stiahnutie Životné situácie Otázky a odpovede Nové Slovensko.sk Všeobecná agenda Nájsť službu Vybrané e-služby Návody Sprievodca Tlač obsahu O portáli Návody Tlačivá Slovník Inštitúcie Metodické usmernenia Úložisko formulárov Úložisko záznamov Sťažnosti a petície Vyhlásenie o cookies Osobitné postupy ITVS Zverejnené služby Mapa stránok Životné situácie - informačný obsah Aktuality cez RSS'
// short Portuguese copy, told mostly by those same short words
const shortPortuguese =
  'O carro é o melhor do mercado. A entrega é feita no dia seguinte e o cliente paga na loja. O preço inclui o seguro e a manutenção. Se o carro tiver um problema, a oficina resolve no mesmo dia.'

test("a Slovak menu's `a`, `o`, `na` don't make it Portuguese", () => {
  expect(detectLanguage(slovakMenu)?.language).not.toBe('pt')
})

test('short Portuguese copy is still told as Portuguese', () => {
  expect(detectLanguage(shortPortuguese)?.language).toBe('pt')
})

test('the two read against each other: Slovak beats Portuguese on Slovak text, and the reverse', () => {
  expect(detectLanguage(slovakMenu, ['pt', 'sk'])?.language).not.toBe('pt')
  expect(detectLanguage(shortPortuguese, ['pt', 'sk'])?.language).toBe('pt')
})
