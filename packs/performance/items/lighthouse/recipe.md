## Done when
The check passes on the PR's preview: PageSpeed Insights' mobile Lighthouse run scores performance 90 or more on the home page, and the page looks and works the same.

## Make what is missing
Read the report's opportunities and diagnostics (PageSpeed Insights for the preview URL, or `npx lighthouse <url> --preset=perf --form-factor=mobile`), and fix the largest first:
- **Largest Contentful Paint / Speed Index:** see `performance/cwv`: hero image size, format and preload; render-blocking CSS and fonts.
- **Total Blocking Time:** less JavaScript on first load: server components, `dynamic()` imports for below-the-fold widgets, third parties through `next/script` with `afterInteractive` or `lazyOnload`, no full libraries for one function.
- **Unused JS/CSS:** drop dead dependencies and global CSS nobody uses.
- **Images:** modern formats, sizes matching the display, lazy loading below the fold.
- Re-run until the score holds across two runs: it moves a few points between runs.

## Stacks
- **Next.js:** `next build` prints each route's first-load JS; keep the home route's small.
- **Astro / static:** islands only where interaction is needed; `astro:assets` for images.

## Hand off only when
The cost is a third-party script the business requires, and it can't be deferred: name it with its measured cost.

## Owning layer
- **site:** the page's own weight and order: images, fonts, render-blocking CSS and JS, third-party tags.
- **infra:** compression and caching, when the server is the slow part.
- Don't touch content or remove features for a score.

## Forbidden shortcuts
- Serving a different, lighter page to Lighthouse's user agent.
- Delaying all scripts until the first interaction so the lab run never sees them.
- Removing content or features from the measured page only.

## Don't
- Don't detect Lighthouse and serve it a different page.
- Don't drop content or features to raise the score.
