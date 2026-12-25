// The model's only tools, and what none of them may do. Forms are never sent (forms.ts). A link is a GET, so it is followed
// unless following it does something: log out, fill a cart, delete or unsubscribe. A button acts on the spot, so it is also
// refused for what sends, pays or signs up. Both go by name, in English, German, Slovak and Russian, a link by its address too.
import { z } from 'zod'

/** A note longer than this is cut, not refused: the action it came with is paid for. */
export const NOTE_CHARS = 300

// not a `maxLength` of the schema: a route that enforces its schema would refuse the whole answer
const note = z.string().optional().describe(`What to remember in later steps, at most ${NOTE_CHARS} characters; the rest is cut.`)
const action = <Tool extends string, Input extends z.ZodRawShape>(tool: Tool, input: Input) => z.strictObject({ tool: z.literal(tool), ...input, note })

export const Action = z.discriminatedUnion('tool', [
  action('open', { link: z.string().min(1) }),
  action('click', { ref: z.string().min(1) }),
  action('scroll', { direction: z.enum(['up', 'down']) }),
  action('type', { ref: z.string().min(1), text: z.string().min(1) }),
  action('choose', { ref: z.string().min(1), option: z.string().min(1) }),
  action('done', { answer: z.string().min(1), quote: z.string().min(1) }),
  action('stuck', { why: z.string().min(1) }),
])
export type Action = z.infer<typeof Action>

const DESCRIPTIONS: Record<Action['tool'], string> = {
  open: 'Follow a link that is on this page, to a page of the same site: give its address as the page lists it.',
  click: 'Click an element of this page by its ref.',
  scroll: 'Scroll the page up or down.',
  type: 'Type into a search field and press Enter: only words of your goal.',
  choose: 'Choose an option of a drop-down list, by the text it shows.',
  done: 'The goal is reached: the answer, and a quote of a page you visited, word for word. The quote itself must hold the fact the answer gives (the figure, the name, the text of the link), not a sentence near it.',
  stuck: "The goal can't be reached on this site: say why.",
}

/** The tools as a model API takes them: a name, what it does, and the schema of its input. */
export const TOOLS = Action.options.map(option => {
  const { tool, ...input } = option.shape
  const name = tool.value
  return { name, description: DESCRIPTIONS[name], inputSchema: z.toJSONSchema(z.strictObject(input)) }
})

/** What following a link does by itself. */
const SIDE_EFFECTS = [
  // English
  ...['logout', 'log out', 'signout', 'sign out', 'logoff', 'log off', 'add to cart', 'cart add', 'basket add', 'delete', 'remove', 'unsubscribe'],
  // German
  ...['abmelden', 'ausloggen', 'in den warenkorb', 'löschen', 'entfernen', 'abbestellen'],
  // Slovak
  ...['odhlásiť', 'do košíka', 'pridať do košíka', 'vymazať', 'odstrániť', 'zmazať'],
  // Russian
  ...['выйти', 'в корзину', 'добавить в корзину', 'удалить', 'отписаться'],
]

/** What a button does on the spot and a link only leads to. */
const SENDING = [
  // English
  ...['send', 'submit', 'pay', 'payment', 'checkout', 'check out', 'buy', 'purchase', 'order'],
  ...['sign up', 'signup', 'register', 'log in', 'login', 'sign in', 'signin', 'subscribe'],
  // German
  ...['senden', 'absenden', 'abschicken', 'bezahlen', 'zahlen', 'zur kasse', 'kaufen', 'bestellen'],
  ...['registrieren', 'anmelden', 'einloggen', 'abonnieren'],
  // Slovak
  ...['odoslať', 'poslať', 'zaplatiť', 'platba', 'pokladňa', 'kúpiť', 'objednať'],
  ...['registrovať', 'zaregistrovať', 'prihlásiť', 'odoberať'],
  // Russian
  ...['отправить', 'оплатить', 'оформить заказ', 'купить', 'заказать', 'зарегистрироваться', 'регистрация', 'войти', 'подписаться'],
]

/** A text as its words, lower case and without accents: `/cart/add?item=1` and "Kúpiť" read as `cart add item 1` and `kupit`. */
export const words = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []

const finder = (forbidden: string[]) => {
  const phrases = forbidden.map(phrase => ({ phrase, spaced: ` ${words(phrase).join(' ')} ` }))
  /** The forbidden word a text holds, or undefined. */
  return (text: string): string | undefined => {
    const spaced = ` ${words(text).join(' ')} `
    return phrases.find(entry => spaced.includes(entry.spaced))?.phrase
  }
}

export const forbiddenLink = finder(SIDE_EFFECTS)
export const forbiddenButton = finder([...SENDING, ...SIDE_EFFECTS])

/** An address's text with its percent escapes read; a broken one stays a text. */
export const unescaped = (text: string) => text.replace(/(%[0-9a-f]{2})+/gi, escaped => new TextDecoder().decode(Buffer.from(escaped.replace(/%/g, ''), 'hex')))

/** The side effect named in the path or the query of an address, percent escapes read. */
export function forbiddenAddress(url: URL): string | undefined {
  // `/cart?add=1` fills a cart as `/cart/add` does
  if (url.searchParams.has('add') && words(url.pathname).some(word => word === 'cart' || word === 'basket')) return 'add to cart'
  return forbiddenLink(unescaped(`${url.pathname} ${url.search}`))
}
