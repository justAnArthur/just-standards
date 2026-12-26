## Done when
The check passes on the PR's preview: an address that doesn't exist, asked for with `Accept: text/markdown`, answers 404 with `Content-Type: text/markdown` and `Vary: Accept`; it says that the page isn't there and links the home page, and `/llms.txt` or the sitemap where the site has them. Browsers still get the HTML page.

## Make what is missing
- Answer the 404 in the same place that answers the site's Markdown: where no document is found for the path, return the short Markdown text with status 404.
- Name the address asked for as text, never as Markdown or HTML of its own: it comes from the request.

## Stacks
- **Next.js:** the route handler the Markdown rewrite leads to; a rewrite alone loses the status, so the handler sets it.
- **Payload + Next:** the same handler, when the document isn't found or isn't published.
- **Astro / static:** the endpoint or edge function that negotiates; a static host's own 404 page can't.

## Hand off only when
The Markdown comes from the CDN (a conversion switched on in its dashboard) and its 404 can't be set from the repo.

## Owning layer
- **Site:** the route or middleware that serves Markdown.
- **Infra:** a CDN that converts pages itself.

## Forbidden shortcuts
- Status 200 with the words "not found".
- A redirect to the home page.
- The home page's Markdown for every unknown address.
