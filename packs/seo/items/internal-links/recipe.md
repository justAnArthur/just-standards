## Done when
The check passes on the PR's preview, and every link from one page of the site to another answers: no 404s, no 5xx, no loop or chain past the 10 hops Google's crawlers follow; and a page that doesn't exist answers 404, so a broken link can be seen as one. A chain of two or more redirects on the site is reported under "to improve": link the final URL directly. A few links answering 401 or 403 (a login) leave the check `manual`, which is done too: a person signs in and checks where they lead.

## Make what is missing
- **Find each link's source:** a hard-coded `href` in a component, a menu or footer entry in the CMS, or a link inside rich text (blog posts and news often carry old URLs: `.html` pages, `/sk/` prefixes, the bare domain or `http://`).
- **Links in content:** rewrite them to the final URL, in the content itself (a one-off script or migration over the CMS documents), not only in the rendering. Run it for every locale.
- **A page that moved:** link its new URL. Keep a redirect for outside links, straight to the final URL in one hop (old → new, not old → `/sk/old` → new).
- **A document that's gone** (a PDF, an old offer): link the current version if the repo, the CMS media or the site has one; otherwise remove the link and the sentence that offers it.
- **A link that isn't a URL** (a phone number in an `href` without `tel:`, an email without `mailto:`): give it its scheme.

## Stacks
- **Next.js:** redirects in `next.config` `redirects()` with `permanent: true` and the final destination; links with `next/link` to paths from the route table rather than strings.
- **Payload + Next:** a migration (`payload migrate:create`) that rewrites URLs in rich-text fields; the link field type for menus so editors pick documents, not URLs.
- **Astro / static:** `redirects` in `astro.config` or the host's redirect file (`vercel.json`, `_redirects`), one hop each.

## Hand off only when
A linked document is legally required (terms, a complaints form) and exists neither in the repo, the CMS, the site nor the business context: say which document and where it's linked.

## Owning layer
- **The site:** hard-coded links in components, the route table, `next.config` redirects.
- **CMS content:** links inside documents, menus and footers: fix them in the content (a migration for many), every locale.
- **Payload + Next on the shared toolkit (payload-www):** the redirects plugin and the not-found handling when the toolkit provides them.
- **Infra:** a host-level catch-all or rewrite that answers 200 for every path.
- Don't touch: other sites' redirects in a shared repo.

## Forbidden shortcuts
- A catch-all route or rewrite answering 200 (the home page, a search page) for any unknown path, so broken links look alive.
- Redirecting unknown URLs to the home page.
- Hiding broken links with `rel="nofollow"`, CSS, or a `span` with a click handler instead of an `<a href>`.
- Deleting a link that has a working replacement.

## Don't
- Redirect unknown URLs to the home page (a soft 404), or hide broken links with `rel="nofollow"` or CSS.
- Delete content to get rid of a link that has a working replacement.
- Change redirects other sites in the same repo rely on without checking them.
