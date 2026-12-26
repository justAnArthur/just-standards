## Done when
The check passes on the PR's preview: the price list the home page links names its amounts, with a currency, in the HTML as served, or says that a price is on request; every `Offer` in the page's data has a `price` and a `priceCurrency`, and the same price is on the page.

## Make what is missing
- Take the prices from where the site keeps them (the CMS, the shop, the price file). Never from memory, and never a guess.
- Render them on the server, all of them: those behind a monthly/yearly switch too.
- A price list that is only a picture or a PDF becomes a table on the page; the PDF may stay as a download.
- Write the offers' data from the same values as the text.

## Stacks
- **Next.js:** fetch the prices in a server component; a client component may switch what is shown.
- **Payload + Next:** a collection or global owns the prices, and the page and its JSON-LD read it.
- **Astro / static:** a data file read at build time.

## Hand off only when
The amounts are in no place the repo reaches, or the owner has to decide whether to publish them.

## Owning layer
- **CMS content:** the amounts.
- **Site:** how they are rendered, and their data.
- A person decides what a thing costs.

## Forbidden shortcuts
- A price in the data only, or in an element visitors don't see.
- "On request" where the site shows a price.
- `price: 0` for what isn't free.
- An invented or rounded amount.
