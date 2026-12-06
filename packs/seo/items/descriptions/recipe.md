## Done when
The check passes on the PR's preview, and every page in the sitemap has a `<meta name="description">` of 70–160 characters that says what that page offers, different from every other page's (each locale's version in its own words) and from the page's title.
Google sets no length limit and cuts the snippet to fit the device; the 70–160 characters are this standard's budget for a description that is shown whole, so keep to them.

## Make what is missing
- Write each from the page's own content: one or two plain sentences on what a visitor finds or can do there, in the page's language.
- **Collections:** a template per collection built from the document's facts (a car's class, seats and transmission from the fleet data; a branch's city and hours; a post's summary or first paragraph, shortened to a sentence). A CMS SEO description, when set, wins.
- **Too short:** a booking or account page's "Manage your booking" becomes what the visitor can do there and with what (the reservation number, the email).
- **Too long:** rewrite to one sentence; don't cut mid-word.

## Stacks
- **Next.js:** `description` in `generateMetadata` per route; the root layout's description is only the fallback, and a fallback on every page is a duplicate.
- **Payload + Next:** `meta.description` from the SEO plugin, falling back to the collection template; make the field part of the editors' form so new documents get one.
- **Astro / static:** a `description` prop on the layout, required.

## Hand off only when
Nothing on this item needs a person: descriptions are written from what each page says.

## Owning layer
- **Next.js / Astro:** each route's metadata (`generateMetadata`, the layout's prop), from the page's own data.
- **Payload + Next on the shared toolkit (payload-www):** the toolkit's metadata builder for the fallback template; each document's SEO description and a translation per locale are CMS content.
- Don't touch: the title or `og:site_name` to dodge the "copy" finding.

## Forbidden shortcuts
- The title (or the site name) repeated as the description.
- One description copied to every locale's version of a page, or to every page of a collection.
- Lorem ipsum, keyword lists, or the URL or title appended to make descriptions unique.
- A description served only to crawlers.

## Don't
- Put the same site-wide description on every page, or make them unique by appending the URL or the title.
- Claim prices, discounts, ratings or availability the page doesn't state.
- Pad a short description with keywords to reach 70 characters.
