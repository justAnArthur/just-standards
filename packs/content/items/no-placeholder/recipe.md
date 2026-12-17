## Done when
The check passes on the PR's preview, and no crawled page shows filler text (Lorem ipsum and its relatives), a template's sample copy ("Your text here", "Sample text", "John Doe"), WordPress's own sample content (the tagline "Just another WordPress site", the post "Hello world!", the sample page, in any language), a to-do (TODO, FIXME), an unfilled template (`{{name}}`, `{name}`, `${x}`), a code value rendered as text (`undefined`, `null`, `NaN`, `[object Object]`) or a link built from one (`/cars/undefined`), a placeholder image, a "coming soon" / "under construction" section, or no text at all; image texts and the page description included.

## Make what is missing
- **Find where each leftover comes from** (the evidence names the page and quotes the text): a CMS entry, a translation file, a component.
- **A code value as text:** the data is missing or arrives under another name. Fix the field mapping, and render nothing (or the section without that line) when the value is absent: `price != null && …`, not a string of `undefined`. A `NaN` price usually means a string was parsed as a number with a comma decimal (`"22,50"`).
- **An unfilled template:** the variable isn't passed to the translation (`t('hello', { name })`) or the CMS text holds a token nothing replaces.
- **Filler, to-dos, "coming soon":** write the real text from facts on the site and in the business context, in the site's language and voice. When there is nothing true to say yet, remove the section; don't ship a "coming soon".

- **WordPress's sample content:** write the site's own tagline in Settings → General (one sentence on what the business does) or leave it empty, and check the home page's title and description in the SEO plugin, which take it over. Delete the "Hello world!" post and the sample page (or move them to the trash), in every language of the site, then take them out of menus and the sitemap.

## Stacks
- **Next.js / React:** guard optional values in JSX; `next-intl` and `i18next` report missing interpolation values in development.
- **WordPress:** Settings → General, Posts, Pages; `wp option update blogdescription`, `wp post delete` with WP-CLI.
- **Payload / Strapi:** required fields on the collection, so an entry can't be published half-filled.
- **Astro / static:** the same guards in the components.

## Hand off only when
The missing text is a business fact (a price, an address, an opening date) found neither on the site nor in the business context: ask with the exact place it goes.

## Don't
- Don't replace a placeholder with made-up facts.
- Don't hide a section with CSS: remove it or fill it.

## Owning layer
- **CMS content:** filler, sample copy, "coming soon" sections and placeholder images in entries: replace or unpublish them in the CMS, for every language.
- **Site:** code values rendered as text (`undefined`, `NaN`) and unfilled templates: the component or the translation call that should pass the value.
- **Toolkit (payload-www):** required fields and defaults of shared collections, so an entry can't be published half-filled.
- Don't touch the UI library to filter words out of text.

## Forbidden shortcuts
- Filtering the words the check looks for ("Lorem", "TODO", "undefined") out of the rendered text instead of fixing the source.
- Hiding the section with CSS or `hidden` while it stays in the HTML.
- Replacing filler with other filler ("Text", "Sample", "Your text here", "John Doe") or a placeholder image service.
- The sample post or tagline renamed or hidden by the theme while it stays published, in the feed or in the page's title.
- Swapping `undefined` for an empty string where a real value (a price, a name) should be.
- An empty page: removing all the content so nothing is left to match.
