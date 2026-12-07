## Done when
The check passes on the PR's preview: every page of the crawl (the home page, a sample of the sitemap, pages found by links) is served as UTF-8 and says so where a browser looks first: `Content-Type: text/html; charset=utf-8`, or `<meta charset="utf-8">` as the first element of `<head>` (within the first 1024 bytes), and its bytes are valid UTF-8.

## Make what is missing
- Move `<meta charset="utf-8">` to the very top of `<head>`, before any inline script or style.
- When the bytes aren't UTF-8, find the template or data file saved in another encoding (often a Windows-1250 export from an old CMS) and convert it with `iconv`.

## Stacks
- **Next.js:** Next writes `<meta charSet="utf-8">` first and sends the header; a custom `<head>` script placed before it in `app/layout.tsx` is the usual cause.
- **Astro / static:** the first tag in the layout's `<head>`; on nginx, `charset utf-8;`.

## Hand off only when
Never.

## Don't
- Don't declare UTF-8 on bytes that aren't: convert the file.

## Owning layer
- **Site:** the root layout (`<meta charset>` as the first tag of `<head>`) and the server's `Content-Type` header (`next.config` headers, nginx `charset utf-8;`).
- **Toolkit (payload-www):** when the layout or headers come from the shared toolkit, fix them there for every site.
- **Infra:** a proxy or CDN rule that rewrites `Content-Type` without the charset.
- Don't touch CMS content to fix an encoding the template gets wrong; convert files that are stored in another encoding instead.

## Forbidden shortcuts
- `<meta charset="utf-8">` on the home page only, other templates left as they are.
- Declaring UTF-8 in the header or `<meta>` over bytes that are still Windows-1250 or Latin-1.
- Stripping the non-ASCII characters (`Požičovňa` → `Pozicovna`) so the bytes happen to be valid.
- A second, conflicting `<meta charset>` added after the first 1024 bytes.
