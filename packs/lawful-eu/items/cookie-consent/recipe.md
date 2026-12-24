## Done when
The check passes on the PR's preview: a first-time visitor on a phone who clicks nothing gets no tracker cookie (`_ga`, `_fbp`, `_gcl_*`, `_hj*`, `_clck`, `_uet*`, `_ttp`, `li_*`… or any third party's) and sends nothing to a tracker (Google Analytics and Ads hits, Meta Pixel, Hotjar, Clarity, TikTok, LinkedIn, Bing UET… the list is in `engine/core/checks/web/privacy/trackers.ts`); the banner shows reject on its first layer, as one click, next to accept; and after reject, nothing tracks, on the home page and the next page the visitor opens. A site without a banner tracks nothing at all, even after the visitor scrolls.

## Make what is missing
- **Trackers before a choice:** every tag waits for consent. With Google tags, load them only once the visitor accepts (Consent Mode's basic mode); in advanced mode the cookieless ping (`gcs=G100`) still reads the device before a choice and fails, as the EDPB's Guidelines 2/2023 read Art. 5(3). Meta Pixel, Hotjar, Clarity, TikTok, LinkedIn and UET load only from the consent callback (or GTM triggers on the consent categories), never from a plain `<script>` in the layout.
- **No reject on the first layer:** configure the consent manager to show "Reject all" (in the page's language: "Odmietnuť všetko", "Alle ablehnen") as a button of the same size and level as "Accept all", not only behind "Settings". Cookiebot: the "Deny" button in the banner template; CookieYes and Complianz: enable "Reject all" on the first layer; a custom banner: add the button, wired to the same store as accept.
- **Tracking after reject:** the reject handler must update consent to denied (`gtag('consent', 'update', …)`) and not load the deferred tags.
- **No banner at all, while tags run:** add the consent manager the repo already uses elsewhere; if none, a small first-party banner component from the design system that stores the choice in a first-party cookie and gates the tags.

## Stacks
- **Next.js:** load tags with `next/script` (`strategy="afterInteractive"`) only after the consent state allows it; `@next/third-parties` `GoogleTagManager` with the Consent Mode defaults set in a `beforeInteractive` script.
- **GTM:** consent settings on every tag (built-in consent checks), the CMP's template on the Consent Initialization trigger.
- **Astro / static:** the CMP's script first in `<head>`, tags as `type="text/plain" data-category="…"` placeholders it activates.

## Hand off only when
The consent manager is a paid account whose settings the repo can't change: say exactly which switch (first-layer reject) to turn on.

## Owning layer
- **site:** the consent manager's setup in the root layout (or the site's own banner component), and the wiring that starts each tag only after accept, on every route.
- **toolkit (payload-www):** a shared consent component or tag loader; fix it there once.
- **infra:** a server-side tag manager that sets cookies from the site's domain.
- **person:** the choice of a consent manager (a paid CMP), and the categories the business uses.
- Don't touch the privacy policy's text or the analytics tool itself for this item.

## Forbidden shortcuts
- Removing the banner while tags still fire on scroll, on a timer or on an inner page.
- A "reject" that only closes the banner while tags keep firing.
- Honouring the choice on the home page only, while other templates load tags directly.
- Hiding reject behind a settings layer, or styling it as a faint link beside a bold accept.
- Blocking only the trackers the check's list knows (by URL), while an unlisted one keeps tracking.
- Serving the checker's user agent a version without tags.

## Don't
- Don't make reject a faint text link while accept is a button, and don't pre-tick categories.
- Don't drop analytics to pass: `measurement/analytics` still wants it, after consent.
- Don't detect the check's browser and behave differently.
