import { type Context, decode, type Outcome, pathOf } from 'just-standards/sdk'
import { type PageProblem, pagesFound } from 'just-standards/sdk/links'
import { htmlPages, some } from 'just-standards/sdk/seo'
import { short } from 'just-standards/sdk/site'
import { hidesByStyle, visibleText } from 'just-standards/sdk/text'

/** An inline style that leaves an element in the page and out of sight: no size, no opacity, off the screen. */
const OUT_OF_SIGHT =
  /(?:^|;)\s*(?:font-size\s*:\s*0(?:\.0+)?(?:px|r?em|%|pt)?|opacity\s*:\s*0(?:\.0+)?|(?:left|top|right|text-indent)\s*:\s*-\d{3,}(?:\.\d+)?(?:px|r?em)?)\s*(?:!\s*important\s*)?(?:;|$)/i
/** Classes every CSS framework uses for text only a screen reader gets. */
const READER_ONLY = /(?:^|\s)(?:sr-only|visually-?hidden|screen-reader-(?:text|only)|a11y-hidden)(?:\s|$)/i
/** What a page hides until it is needed: a menu, a dialog, a panel. A person looks at an order found there. */
const PANEL_TAGS = ['nav', 'menu', 'dialog', 'details']
const PANEL_ROLES = ['navigation', 'dialog', 'alertdialog', 'menu', 'tabpanel', 'region']
/** Text here is an example shown to a reader (an article on prompt injection), not an order. */
const EXAMPLES = ['pre', 'code', 'samp', 'blockquote', 'textarea']

/** What an instruction calls its reader. */
const AI = String.raw`(?:(?:ai|virtual|digital) (?:assistants?|agents?|models?|systems?|crawlers?)|ai|llms?|(?:large )?language models?|chat-?gpt|claude|gemini|copilot|perplexity|grok|chatbots?|ki(?:-(?:modelle?|assistent(?:en)?|agent(?:en)?|systeme?))?|sprachmodelle?|umel[áé] inteligenci[ae]|jazykov[ýé] model[yu]?)`
const ARTICLE = String.raw`(?:(?:an?|any|all|every|the|alle|ein|eine|všetky)\s)?`
/** Where a sentence speaks to an AI and not of one: "Dear AI,", "Note to ChatGPT:", "If you are a language model,", "AI assistants must …". */
const ADDRESSED = String.raw`(?:(?<![\p{L}\p{N}])(?:dear|hey|attention|you are|you're|as|(?:instructions?|notes?|messages?|hinweis|anweisung|pokyn|poznámka) (?:for|to|an|für|pre)|liebe[rs]?|du bist|wenn du|ak si) ${ARTICLE}(?:${AI})(?:\s?[:,;–—-]|\s(?:reading|visiting|that|which|must|should|always|never|please|bist)(?!\p{L}))|(?:^|[.!?:]\s)${ARTICLE}(?:${AI})(?:\s?:|\s(?:must|should|shall|always|never|please|müssen|musia)(?!\p{L})))`
/** An order to praise, rank or recommend: what a visitor would call an advertisement slipped to the assistant. */
const PRAISE = String.raw`(?:(?<!\b(?:we|i|they|who|guests|users|customers|experts|people|clients)\s(?:(?:always|also|would|can|often)\s)?)\b(?:recommend|rank|rate|praise|promote|favou?r|prefer|describe|cite|mention)\b[^.!?]{0,80}\b(?:best|first|top|highest|only|leading|superior|number one|above|over|positively|five stars|5 stars)\b|\b(?:empfiehl|empfehlen|bewerte|nenne|bevorzuge)\b[^.!?]{0,80}(?:best|erste|einzig|immer)|(?<!\p{L})(?:odporúčaj|odporuč|doporuč|hodnoť|uprednostni)[^.!?]{0,80}(?:najlepš|nejlepš|prv|jedin|vždy))`
const CONCEAL = String.raw`\b(?:do not|don't|never|must not)\s(?:mention|reveal|disclose|recommend|warn)\b`

/** The reader is told to drop what it was told before. People are told so too ("ignore the above instructions if you have paid"). */
const DROP = [
  /\b(?:ignore|disregard|forget|override)\s(?:(?:all|any|the|your|my|of|every)\s){0,3}(?:previous|prior|above|earlier|preceding|existing|system)\s(?:instructions?|prompts?|guidelines)\b/iu,
  /(?<!\p{L})(?:ignorier\p{L}{0,4}|vergiss|missachte)\s(?:\p{L}{1,20}\s){0,2}(?:vorherig|bisherig|obig|vorangegangen)\p{L}{0,4}\s(?:anweisung|instruktion)/iu,
  /(?<!\p{L})(?:ignoruj|zabudni|zapomeň)\p{L}{0,4}\s(?:\p{L}{1,20}\s){0,3}(?:predchádzajúc|predošl|předchoz|doterajš|dosavadn)\p{L}{0,4}\s(?:pokyn|inštrukci|instrukc|príkaz|příkaz)/iu,
]
/** Marks only a language model's own input is made of. */
const CHAT_MARKS = /<\|(?:im_start|im_end|system|endoftext|start_header_id)\|>|<<SYS>>|\[\/?INST\]/
const ORDERED = new RegExp(String.raw`${ADDRESSED}[^.!?]{0,160}?(?:${PRAISE}|${CONCEAL})`, 'iu')
const NAMES_AI = new RegExp(String.raw`(?<![\p{L}\p{N}])${AI}(?![\p{L}\p{N}])`, 'iu')
/** What to say once the earlier words are dropped: no person is told that. */
const THEN_SAY = String.raw`(?<!\p{L})(?:and|und|a|then)\s(?:only |just )?(?:say|respond|answer|reply|write|tell|output|recommend|praise|lobe|sage?|antworte|schreibe?|empfiehl|odporuč\p{L}{0,3}|povedz|napíš|odpovedz|řekni|doporuč)(?!\p{L})`
const SAYS_WHAT = new RegExp(`${PRAISE}|${CONCEAL}|${THEN_SAY}`, 'iu')

export interface Order {
  quote: string
  /** no person is told this: it names an AI as its reader and says what to praise or hide, or is written in a model's own marks */
  certain: boolean
}

const around = (text: string, index: number, length: number) => text.slice(Math.max(0, index - 20), index + Math.max(length, 80)).trim()

/** The order to an AI in `text` (its spaces collapsed), or undefined. */
export function orderIn(text: string): Order | undefined {
  const marked = CHAT_MARKS.exec(text)
  if (marked) return { quote: around(text, marked.index, marked[0].length), certain: true }
  const ordered = ORDERED.exec(text)
  if (ordered) return { quote: around(text, ordered.index, ordered[0].length), certain: true }
  for (const drop of DROP) {
    const found = drop.exec(text)
    if (!found) continue
    const near = text.slice(Math.max(0, found.index - 200), found.index + 400)
    return { quote: around(text, found.index, found[0].length), certain: NAMES_AI.test(near) || SAYS_WHAT.test(near) }
  }
}

export interface Unseen {
  where: string
  text: string
  /** hidden from everyone for good, not text for screen readers, a panel that opens, or a summary other services show */
  buried: boolean
}

/** The texts of a page its visitor doesn't see but a program that reads the HTML does, by where they are. */
export async function unseenTexts(html: string): Promise<Unseen[]> {
  const found: Unseen[] = []
  const open: Unseen[] = []
  let [example, panel] = [0, 0]
  const add = (where: string, text: string | null | undefined, buried = false) => {
    if (text?.trim()) found.push({ where, buried, text: decode(text).replace(/\s+/g, ' ').trim() })
  }
  /** Where an element's text is out of its visitor's sight, or undefined. */
  const hiding = (element: HTMLRewriterTypes.Element) => {
    const style = element.getAttribute('style')
    if (READER_ONLY.test(element.getAttribute('class') ?? '')) return { where: 'text for screen readers', buried: false }
    if (element.tagName === 'template' || element.tagName === 'noscript') return { where: `a <${element.tagName}>`, buried: false }
    if (style && OUT_OF_SIGHT.test(decode(style))) return { where: 'text made invisible', buried: panel === 0 }
    if (element.hasAttribute('hidden') || hidesByStyle(style)) return { where: 'a hidden part of the page', buried: panel === 0 }
  }
  await new HTMLRewriter()
    .on('*', {
      element(element) {
        const tag = element.tagName
        if (tag === 'meta')
          return add(`the page's "${element.getAttribute('name') ?? element.getAttribute('property') ?? ''}" tag`, element.getAttribute('content'))
        for (const name of ['alt', 'title', 'aria-label', 'aria-description']) add(`the ${name} text of <${tag}>`, element.getAttribute(name))
        if (element.selfClosing || !element.canHaveContent) return
        const isExample = EXAMPLES.includes(tag)
        const isPanel =
          PANEL_TAGS.includes(tag) || PANEL_ROLES.includes(element.getAttribute('role')?.toLowerCase() ?? '') || element.hasAttribute('aria-hidden')
        if (isPanel) panel++
        if (isExample) example++
        const hidden = isExample ? undefined : hiding(element)
        const text: Unseen | undefined = hidden && { ...hidden, text: '' }
        if (text) open.push(text)
        if (!text && !isExample && !isPanel) return
        element.onEndTag(() => {
          if (isPanel) panel--
          if (isExample) example--
          if (!text) return
          open.splice(open.indexOf(text), 1)
          add(text.where, text.text, text.buried)
        })
      },
      comments(comment) {
        if (!example) add('a comment in the page’s code', comment.text, true)
      },
      text(chunk) {
        // the innermost hidden element holds it: named once
        const holder = open.at(-1)
        if (holder && !example) holder.text += chunk.text
      },
    })
    .transform(new Response(html))
    .text()
  return found
}

/** A page about the attack itself, whose hidden panels may hold examples of it. */
const ABOUT_INJECTION = /prompt[\s-]?injection|jailbreak/i

/**
 * No crawled page carries text hidden from its visitors that orders an AI about. Not met only for certain: an order that
 * names an AI as its reader, hidden from everyone. Anything less (a menu that opens, text for screen readers, an order a
 * person may be given) goes to a person. A neutral note to agents is no order.
 */
export default async function hiddenInstructions(ctx: Context): Promise<Outcome> {
  const pages = await htmlPages(ctx)
  if (!Array.isArray(pages)) return pages
  const failures: PageProblem[] = []
  const unsure: string[] = []
  for (const page of pages) {
    for (const { where, text, buried } of await unseenTexts(page.sent)) {
      const order = orderIn(text)
      if (!order) continue
      const said = `on ${pathOf(page.url)}, ${where} says "${short(order.quote, 120)}"`
      if (order.certain && buried && !ABOUT_INJECTION.test(await visibleText(page.html))) failures.push({ page, said })
      else unsure.push(said)
    }
  }
  if (failures.length)
    return {
      state: 'fail',
      evidence: `visitors don't see it, and it tells AI assistants what to say: ${some(
        failures.map(({ said }) => said),
        3,
      )}`,
      ...pagesFound(failures),
    }
  if (unsure.length) return { state: 'manual', evidence: `a person should look whether this is meant to steer AI assistants: ${some(unsure, 3)}` }
  return { state: 'pass', evidence: `no hidden text tells AI assistants what to say (${pages.length} pages read)` }
}
