import { expect, test } from 'bun:test'
import { cfDecode, emailsOf, legalNames, names, validCvr, validIco, validVat, vatCandidate } from './legal.ts'

test('IČO, CVR and VAT numbers by their format and check digits', () => {
  expect(['31322832', '35 763 469', '00151742'].map(validIco)).toEqual([true, true, true])
  expect(['12345678', '3132283', '31322833'].map(validIco)).toEqual([false, false, false])
  expect([validCvr('10150817'), validCvr('10150818')]).toEqual([true, false])
  expect(['SK2020317068', 'SK 2020 317 068', 'DE123456789', 'ATU12345678', 'NL123456789B01'].map(validVat)).toEqual([true, true, true, true, true])
  expect(['SK1234567890', 'SK202031706', 'DE12345678', 'XX123456789'].map(validVat)).toEqual([false, false, false, false])
  expect(['GB123456789', 'CHE-123.456.789 MWST', 'NO123456789MVA'].map(validVat)).toEqual([true, true, true])
  expect(['AND', 'AT20', 'and123456789', 'GB 123 456 789'].map(vatCandidate)).toEqual([undefined, undefined, undefined, 'GB123456789'])
})

test('company names with their legal form, and naming one without its leading words', () => {
  expect(legalNames('Prevádzkovateľ: AVIS Budget Slovakia, s.r.o., Hlavná 1. Partner: Visa Europe Ltd.')).toEqual([
    'AVIS Budget Slovakia s.r.o.',
    'Visa Europe Ltd.',
  ])
  expect(names('Prevádzkovateľom je spoločnosť Budget Slovakia s. r. o.', ['Kontakt AVIS Budget Slovakia s.r.o.'])).toBe('Budget Slovakia s.r.o.')
  expect(names('Acme a.s. is someone else', ['Acme s.r.o.'])).toBeUndefined()
})

test("emailsOf reads an address as written, in a mailto: link, in brackets, and behind Cloudflare's e-mail protection", () => {
  const key = 0x5a
  const hex = [key, ...[...'office@acme.sk'].map(char => char.charCodeAt(0) ^ key)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  expect(cfDecode(hex)).toBe('office@acme.sk')
  expect(cfDecode('00')).toBeUndefined()
  expect(
    emailsOf(
      'Write to hello@acme.de or info (at) acme (dot) de.',
      `<a href="mailto:sales@acme.de?subject=Hi">Sales</a><span data-cfemail="${hex}">[email protected]</span>`,
    ),
  ).toEqual(['hello@acme.de', 'sales@acme.de', 'info (at) acme (dot) de', 'office@acme.sk'])
  expect(emailsOf('Price 29 € at our shop', '<p>no address</p>')).toEqual([])
})
