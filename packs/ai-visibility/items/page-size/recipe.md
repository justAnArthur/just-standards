## Done when
The check passes on the PR's preview: every crawled page has at most 2 MB of HTML as served and 100,000 characters of visible text.

## Make what is missing
- **Too much text:** split it where a reader would: an archive into pages, a manual into chapters, each with its own address and a list that links them. Keep the old address answering.
- **Too much HTML:** find what isn't text: images and fonts written into the page as data, a whole data set in a script, inline SVG repeated per row. Move them to files, and send a page only the data it shows.

## Stacks
- **Next.js:** props of client components are written into the page a second time; pass them only the fields they use.
- **Payload + Next:** query with `select` and `depth`, so whole documents don't reach the page.

## Hand off only when
The long page is a legal text that must stay in one piece: say so, for a waiver.

## Owning layer
- **Site:** the page and its data.
- **CMS content:** where to split a long document.

## Forbidden shortcuts
- Loading the rest of the text only by script: an agent then doesn't read it at all.
- Hiding text, or dropping content a visitor needs.
- A shorter page for crawlers than for people.
