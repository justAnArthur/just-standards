// Contacts that look like contacts and reach no one: a template's sample phone number, an e-mail whose @ is a picture.
import { select } from 'just-standards/sdk'
import { type Anchor, decoded } from 'just-standards/sdk/site'
import { visibleText } from 'just-standards/sdk/text'
import { textNodes } from '../../shared.ts'

/**
 * Numbers templates and forms show, by country code, without it: each begins as no subscriber's number there does, or is
 * the mobile number every local template uses. Digits in order alone prove nothing: `+48 12 345 67 89` is in Kraków, and
 * `777 777 777` is a number someone chose.
 */
const SAMPLES: Record<string, RegExp> = {
  '421': /^(912345678|123456789|0{9})$/,
  '420': /^(123456789|0{9})$/,
  '49': /^(123456789|1234567890|0{9,11})$/,
  '1': /^(1234567890|0{10})$/,
}
/** The country a number without its code is dialled in, by the page's language. */
const HOME: Record<string, string> = { sk: '421', cs: '420', de: '49' }

/** Whether a number is a template's sample; `lang` is the page's language, for a number without its country code. */
export function samplePhone(number: string, lang?: string) {
  const written = decoded(number.replace(/^tel:/i, ''))
    .replace(/(;ext=|[,;pPwWx]).*$/, '')
    .trim()
  const digits = written.replace(/\D/g, '')
  if (/^(\+|00)/.test(written)) {
    const abroad = digits.replace(/^00/, '')
    return Object.entries(SAMPLES).some(([code, sample]) => abroad.startsWith(code) && sample.test(abroad.slice(code.length).replace(/^0(?=[1-9])/, '')))
  }
  const code = HOME[lang?.slice(0, 2).toLowerCase() ?? '']
  return !!code && !!SAMPLES[code]?.test(digits.replace(/^0(?=[1-9])/, ''))
}

/** A phone number in a text, international or national, its digits in groups. */
const NUMBER = /(?<![\w+])(?<!\d[\s.\-/])(?:\+\s?|00)?\(?\d{1,4}\)?(?:[\s.\-/]?\(?\d{1,4}\)?){2,6}(?![\w])/g
/** What stands before a phone number given as a contact: without it a number may be an order's, or the docs of an API. */
const PHONE_LABEL =
  /(^|[^\p{L}])(tel|telef[oó]n\w*|telefon\w*|t[eé]l[eé]phone|phone|mobil\w*|mob|gsm|call( us)?|volajte|zavolajte|volejte|hotline|infolinka|infoline|handy|sími|s[ií]mi)\s*(number|[cč][ií]slo)?\s*[.:]*\s*$/iu
/** The number is said to be an example of how to write one. */
const EXAMPLE =
  /(^|[^\p{L}])(napr|např|pr[ií]klad|form[aá]t|tvar|e\.\s?g\.|example|sample|such as|like this|takto|without spaces|z\.\s?b\.|beispiel|vzor|pl\.|np\.)/iu

/** The page without its forms: a number there shows how to fill a field. */
const withoutForms = (html: string) => {
  const drop = { element: (element: HTMLRewriterTypes.Element) => void element.remove() }
  return new HTMLRewriter().on('form, label, [class*="placeholder" i]', drop).transform(new Response(html)).text()
}

/** Sample numbers the page gives as its phone: in a `tel:` link, or written out. Each number once, as first written. */
export async function samplePhones(html: string, links: Anchor[]): Promise<string[]> {
  const lang = (await select(html, 'html[lang]'))[0]?.attrs.lang
  const found = new Map<string, string>()
  const add = (number: string) => {
    const key = number.replace(/\D/g, '').slice(-9)
    if (!found.has(key)) found.set(key, number)
  }
  for (const link of links) if (/^tel:/i.test(link.href) && samplePhone(link.href, lang)) add(link.href)
  let before = ''
  for (const node of await textNodes(await withoutForms(html))) {
    let shown: boolean | undefined
    const example = () => (shown ??= EXAMPLE.test(`${before} ${node}`))
    for (const match of node.matchAll(NUMBER)) {
      const lead = `${before} ${node.slice(0, match.index)}`
      if (!samplePhone(match[0], lang) || example()) continue
      if (PHONE_LABEL.test(lead)) add(match[0].trim())
    }
    before = node
  }
  return [...found.values()]
}

/** A picture or icon that stands for @, by its class, file or name: `fa-at`, `bi-at`, `at-sign.svg`, `zavinac.png`. */
const AT = /(^|[\s_\-/.#:])(at|at[-_]?sign|at[-_]?symbol|arroba|zavin[aá][cč]|klammeraffe|kukac|snabel-?a)([\s_\-.]|$)/i
/** Mailboxes a business shows, so a spaced-out address is read as one too. */
const MAILBOX = /^(info|office|obchod|predaj|prodej|kontakt|contact|hello|support|podpora|sales|order|orders|objednavky|servis|service|kancelaria|recepcia)$/i
/** A country's flag: `fi fi-at`, `/flags/at.svg` is Austria. */
const FLAG = /flag|country|lang|(^|\s)fi(\s|-)/i
const LABEL = /^(e-?mail|web|website|www|online)$/i
const MARK = ''

/**
 * E-mail addresses whose @ is a picture: `info<i class="fa-at"></i>acme.com`. It reads right, but selected and copied it is
 * `infoacme.com`, and a screen reader says the same. An image whose `alt` is "@" is copied and read with it, and an icon
 * next to a written "@" hides nothing: neither counts.
 */
export async function pictureAddresses(html: string): Promise<string[]> {
  const marked = await new HTMLRewriter()
    .on('i, span, em, b, img, svg', {
      element(element) {
        if (element.tagName === 'img' && element.getAttribute('alt')?.includes('@')) return
        const names = ['class', 'src', 'data-src', 'alt', 'id', 'data-icon', 'data-lucide'].map(
          name => element.getAttribute(name)?.replace(/[?#].*$/, '') ?? '',
        )
        const alt = element.getAttribute('alt')?.trim()
        // a picture described as something else isn't an @
        if (names.some(name => FLAG.test(name)) || (alt && !AT.test(alt))) return
        if (names.some(name => AT.test(name))) element.before(MARK)
      },
    })
    .transform(new Response(html))
    .text()
  if (!marked.includes(MARK)) return []
  const text = await visibleText(marked)
  const found: string[] = []
  for (const [, name = '', before = '', after = '', domain = ''] of text.matchAll(
    /(?<![\p{L}\w@.+-])([\p{L}\w.+-]+)(\s?)(\s?)((?:[\w-]+\.)+[a-z]{2,})(?![\w@-])/giu,
  )) {
    // beside an Austrian domain an "at" picture may be the country
    if (/\.at$/i.test(domain) && (before || after || !MAILBOX.test(name))) continue
    if (LABEL.test(name) || ((before || after) && !MAILBOX.test(name))) continue
    found.push(`${name}[picture]${domain}`)
  }
  return [...new Set(found)]
}
