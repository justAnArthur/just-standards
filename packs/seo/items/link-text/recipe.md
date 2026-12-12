## Done when
The check passes on the PR's preview: every link from a crawled page to another page of the site has text that says where it leads (the page's name, the offer, the action and its object), or, for an image link, an `alt` that does; a generic "Read more", "Čítať viac" or "Mehr" is followed by what it is about, in the text itself or in an `aria-label` that repeats the visible words and adds the rest.

## Make what is missing
- **Cards whose link says "Read more":** link the card's heading (its title is the best link text), or keep the button and give it `aria-label="Read more: <card title>"`, built from the same title the card shows.
- **Icon or logo links:** the logo's `<img alt>` is the site's name; an icon link gets an `aria-label` or visually hidden text naming the page.
- **Empty links** (a wrapper `<a>` around a block with no text): move the `<a>` onto the block's heading, or give it the heading's text as its label.

## Stacks
- **Next.js:** the card and button components take the label from their props (the card's title), never a fixed string.
- **Payload + Next:** the CMS link field's label; a block's "Read more" label is the block's title when the editor leaves it empty.
- **Astro / static:** the same, in the components.

## Hand off only when
The link texts are written content the editors own (a CMS field per link): the fix is a proposal naming the links and the text each should have.

## Owning layer
- **Site:** the card, button and link components that render a fixed "Read more".
- **CMS content:** the link labels editors wrote.
- Don't touch: links to other sites (social icons), which this item doesn't judge.

## Forbidden shortcuts
- An `aria-label` or `title` that differs from what the link shows ("Read more" labelled "Best car rental Bratislava cheap").
- Hidden keyword text inside links.
- Removing the links instead of naming them.
