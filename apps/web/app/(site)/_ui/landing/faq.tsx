// 8. FAQ: native details (DESIGN.md §6, accordions).

const LEFT: [string, string][] = [
  ['Is the free scan really free?', 'Yes. Paste a link and read the whole report, without an account. The result is deleted after 30 days.'],
  ['What do you do on my site?', "We open its public pages in a browser, the way a visitor does. We don't log in, send forms or load-test anything."],
  [
    'Does a clean report mean my site is legal?',
    "No. A report is evidence: what we checked, on which date, against which sources. It isn't legal advice, and we never put a seal on a site.",
  ],
  [
    "Which countries' laws do you check?",
    "The EU-wide duties today. When a site shows where it's based (an imprint, a currency, a domain), national checks are added. The report says what it read and how sure it is.",
  ],
]
const RIGHT: [string, string][] = [
  [
    'How do the fixes work?',
    'Each finding has a fix prompt you can paste into your coding agent. With a watch, we can also run the fix ourselves, re-check it on your preview and open a pull request.',
  ],
  ['Can I send the report to my clients?', "Yes, it's written to be forwarded. From 5 watched sites, reports carry your studio's name instead of ours."],
  [
    'Where does each check come from?',
    'Each check is code that names its basis: a law, a standard such as WCAG, or a practice with its reason. The checks are open source, so you can read every one.',
  ],
  ['When can I start a watch?', 'Watches open to the waitlist first. Founding spots are held for the first 50 accounts, until 28 February 2027.'],
]

const Column = ({ items }: { items: [string, string][] }) => (
  <div className="faq-col">
    {items.map(([q, a]) => (
      <details key={q}>
        <summary>{q}</summary>
        <p>{a}</p>
      </details>
    ))}
  </div>
)

export function Faq() {
  return (
    <section className="section" id="faq" aria-labelledby="faq-title" data-reveal>
      <span className="eyebrow">
        <i />
        Questions
      </span>
      <h2 id="faq-title" className="section-title">
        Asked before
        <br />
        you scan.
      </h2>
      <div className="panel panel-wide">
        <div className="faq">
          <Column items={LEFT} />
          <Column items={RIGHT} />
        </div>
      </div>
    </section>
  )
}
