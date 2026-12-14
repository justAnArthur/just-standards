## Done when
The check passes on the PR's preview: axe-core finds no serious or critical `color-contrast` or `link-in-text-block` violation on the home page and four pages spread across the sitemap, at 1366×900. Body text reaches 4.5:1 against its background (3:1 at 24 px, or 19 px bold, and up), and links inside running text are underlined or otherwise told apart without colour.

## Make what is missing
Reproduce on the dev server: `await import('https://cdn.jsdelivr.net/npm/axe-core/axe.min.js'); (await axe.run({ runOnly: ['color-contrast', 'link-in-text-block'] })).violations` in Chrome's console, or Playwright if the repo has it. The evidence names the page and how many nodes fail; axe's result gives each node's foreground, background and ratio.
- Change the colour token, not the element: darken the brand grey or accent in the design system until its text reaches the ratio, and check every component that uses the token.
- A brand colour that can't change gets a darker text variant (`--brand-text`) used for text on light backgrounds, the original kept for fills.
- Placeholder text and text on coloured buttons count too; disabled controls and logos don't.
- Links in paragraphs: `text-decoration: underline` in the prose styles (Tailwind Typography's `prose a`, the CMS rich-text renderer).
- A failure inside the cookie banner counts: the banner is part of the page while it shows (WCAG conformance requirement 2, full pages), and the check reads the page with it open. Fix it in the consent tool's own settings or template (its colours, its button and link labels), not around it.

## Stacks
- **Next.js + Tailwind:** the colour scale in `tailwind.config` or the `@theme` tokens in `globals.css`; change the shade the text classes use.
- **Payload + Next:** rich-text links are rendered by the site's serializer: underline there.
- **Astro / static:** the CSS custom properties in the base stylesheet.

## Hand off only when
The colour is a registered brand colour whose guidelines forbid a darker variant: propose the variant with its ratio and let a person decide.

## Owning layer
- **ui:** the design tokens and the text, button and link components.
- **site:** page-level styles that override the tokens, and the prose styles of rich text.
- **toolkit (payload-www):** shared blocks' colours, when the site imports them; fix upstream.
- **consent:** the consent tool's settings and template, for a failure inside the cookie banner.
- Don't restyle a third party's embed.

## Forbidden shortcuts
- Fixing contrast inline on the checked elements while the token stays too light.
- Hiding the low-contrast text from axe (`aria-hidden`, moving it into a pseudo-element or a background image).
- Text turned into an image so axe can't measure it.
- Fixing the home page while the templates behind it keep the colour.
- Hiding the cookie banner from the checker, or closing it by script for the checker only.

## Don't
- Don't exclude rules or pages from the check, and don't lighten the background in a way that breaks other text on it.
