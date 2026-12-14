## Done when
The check passes on the PR's preview, and on every page that carries `FAQPage` markup, the markup is the page's own FAQ: a `mainEntity` of `Question`s, each with its `name` and an `acceptedAnswer` whose text a visitor reads on that page (open or in a collapsed `<details>`, not only in the markup). Pages without FAQ markup are not held to it.

## Make what is missing
- **One source for both:** the FAQ's questions and answers live in one place (a CMS collection or block, a content file), and the page renders the visible list and the JSON-LD from it. Answer text in the markup is the visible answer, with its links and emphasis stripped.
- **A page with markup but no visible FAQ:** render the FAQ on the page (an accordion of `<details>` keeps it short), or remove the markup.
- **Several FAQ pages per locale:** each locale's page carries its own language's questions and answers.

## Stacks
- **Next.js:** a server `<Faq items>` component that renders the list and `<script type="application/ld+json">` from the same array.
- **Payload + Next:** an FAQ block or collection with `question` and rich-text `answer`; the block's component renders both, the answer converted to plain text for the JSON-LD.
- **Astro / static:** the same component in the page, fed from a content collection.

## Hand off only when
Nothing on this item needs a person: the questions and answers are already the site's.

## Owning layer
- **The site:** the FAQ component that renders the list and the markup.
- **CMS content:** the questions and answers themselves (fix a wrong answer in the CMS, not in the markup).
- **Payload + Next on the shared toolkit (payload-www):** the FAQ block and its JSON-LD, when the toolkit ships them: fix them there.
- Don't touch: pages without an FAQ (don't add FAQ markup to pages that have none: Google no longer shows FAQ rich results, and markup for questions the page doesn't ask is untrue).

## Forbidden shortcuts
- Answers or questions that are only in the JSON-LD, or in an element hidden from everyone.
- An FAQPage with no questions, or one copied onto pages that don't show it.
- Markup answers that differ from the visible ones (longer, promotional, another language).

## Don't
- Invent questions or answers the business hasn't given; prices, deposits and conditions come from the site and the business context only.
