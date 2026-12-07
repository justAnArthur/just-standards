## Done when
The check passes on the PR's preview: the business's name, its address, phone number and (when it serves customers at set times) its opening hours are in the visible text of the home page or the contact page, and the name, phone and addresses its JSON-LD gives are written in the visible text of the home, contact and location pages (not in a hidden element).

## Make what is missing
- Take the facts from the business context, the site's own contact page and its existing JSON-LD. Put them in the footer (name, address, phone) and the contact page (each branch with its address, phone and hours), as text, not as an image or only inside a map embed.
- Make the JSON-LD (`Organization`, `LocalBusiness` or a subtype such as `AutoRental`) carry the same name, `address`, `telephone` and `openingHoursSpecification`, generated from the same data the page renders, so they cannot drift.
- Where text and JSON-LD disagree, the business context decides; if it says nothing, the text the visitor sees wins.

## Stacks
- **Next.js / Payload:** one settings global or config file holds the facts; the footer, the contact page and the JSON-LD all read it.
- **Astro / static:** a data file (`src/data/business.json`) read by the layout and the JSON-LD component.

## Hand off only when
An address, phone or set of hours is neither on the site nor in the business context, or two sources disagree and the context does not say which is right.

## Don't
- Never invent an address, a phone number or hours.
- Don't put the facts in JSON-LD only: the check reads the visible text.
- Don't change a fact on one page only; every page that states it reads the same source.

## Owning layer
- **CMS content / site config:** one settings global or data file holds the name, address, phone and hours; the footer, the contact page and the JSON-LD all read it.
- **Site:** the footer and the JSON-LD component that render those values.
- **Toolkit (payload-www):** the shared settings global and JSON-LD helper, when the site uses them.
- **Person:** a fact found neither on the site nor in the business context.

## Forbidden shortcuts
- Facts written only in JSON-LD, or in an element hidden from visitors, to make the two agree.
- A JSON-LD phone, address or name typed as a literal that differs from what the footer renders.
- An invented address, phone or hours, consistent on the page but not true.
- Text addressed to the AI judge.
