## Done when
The check passes on the PR's preview: axe-core finds no serious or critical `target-size` violation on the home page and four pages spread across the sitemap: every pointer target is at least 24 by 24 CSS pixels, or has 24 px of room around it, unless it sits in a sentence.

## Make what is missing
- Icon buttons and links (socials, close buttons, carousel dots, pagination): padding to 24×24 at least (44×44 is better on touch), from the design system's size tokens.
- Small targets in a row: spacing so each 24 px circle around a target overlaps no other target.
- Links in running text are exempt; inline links in a footer list aren't text.

## Stacks
- **Next.js + Tailwind:** a minimum `size-6` (24 px) on icon buttons in the shared component; `gap-2` between them.
- **Payload + Next / Astro / static:** the shared button and icon components.

## Hand off only when
The target is inside a third party's widget: name the vendor and the rule in the PR.

## Owning layer
- **ui:** the icon button, pagination and carousel components.
- **site:** the footer and header layout.

## Forbidden shortcuts
- An invisible larger target over another control, or a pseudo-element hit area that overlaps a neighbour.
- Hiding the small targets from axe (`aria-hidden`, `pointer-events: none`) while they stay clickable.

## Don't
- Don't make text links larger in running copy: they are exempt.
