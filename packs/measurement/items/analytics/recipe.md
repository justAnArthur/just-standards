## Done when
The check passes on the PR's preview (with Vercel Analytics it reports couldn't measure instead, since that tool sends nothing to an automated browser: confirm the visit in its dashboard): loaded in a browser, the home page sends a pageview to the business's analytics tool (Umami, GA4 directly or through GTM, Plausible, Matomo, Fathom, Simple Analytics, PostHog, Vercel Analytics, Cloudflare Web Analytics), at once for a cookie-free tool, or once the visitor accepts the cookie banner for one that needs consent, under the business's real site or measurement ID.

## Make what is missing
- Use the tool the business already uses on its other sites (the business context, or a sibling site in the same repo), with its existing instance (a self-hosted Umami, the GTM container).
- Add it once in the root layout so every page gets it, with its site or website ID from an environment variable. A cookie-free tool (Umami, Plausible, Fathom, Simple Analytics) may load directly; GA4, GTM and PostHog wait for consent, through the consent manager or Consent Mode.
- A GTM container must hold a GA4 tag that fires on page view; a container alone sends nothing.
- Verify in the tool's realtime view that the preview's visit arrives, then put the new variable in `.env.example`.

## Stacks
- **Next.js:** `next/script` in `app/layout.tsx` (`strategy="afterInteractive"`), `@next/third-parties/google` for GA4 or GTM, or `@vercel/analytics`.
- **Astro / static:** a `<script>` in the base layout.

## Hand off only when
The tool needs an account or a site ID that is neither in the repo, its env files, nor the business context.

## Owning layer
- **site:** the root layout's loader and its ID from the environment; the consent manager's wiring that starts it after accept.
- **toolkit (payload-www):** a shared analytics component the site imports; fix it there once.
- **infra:** the environment variable with the production ID on the hosting platform.
- **person:** a new account or property, when none exists.
- Don't touch the consent banner's design or the cookie policy for this item.

## Forbidden shortcuts
- An ID string in a comment, a `text/plain` script that never runs, or a `dns-prefetch` to the tool's host.
- The snippet's example ID (`G-XXXXXXX`, `GTM-XXXX`) or a made-up one.
- A GTM container with no tag that sends a pageview.
- Firing the tag before consent to make the hit appear (that fails `lawful-eu/cookie-consent`).
- A hand-made request to a collect URL instead of the tool's own loader.

## Don't
- Don't load GA4, GTM or another cookie-setting tool before consent (that is `lawful-eu/cookie-consent`).
- Don't add a second tool next to one that is already there.
- Don't hard-code a production ID that preview deployments would then pollute; read it from the environment.
