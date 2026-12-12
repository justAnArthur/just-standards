## Done when
The check passes on the PR's preview: after a visitor accepts the cookie banner and comes back, the page (or the cookie policy its footer links) shows a control that reopens the choice: a "Cookie settings" link or button in the shared footer ("Cookie-Einstellungen", "Nastavenia cookies", "Gérer les cookies"), or the consent manager's floating button, and using it lets the visitor reject what they accepted.

## Make what is missing
- **A consent manager with a reopen control:** switch it on (Cookiebot's widget or `Cookiebot.renew()`, CookieYes' revisit button, OneTrust's floating button or the `ot-sdk-show-settings` link, Usercentrics' privacy button, Complianz's "Manage consent").
- **A footer link:** add "Cookie settings" (per locale) to the shared footer, beside the privacy policy, calling the consent manager's API to reopen its banner on its settings layer.
- **A banner of the site's own:** give it a function that reopens it, and call it from the footer link; the stored choice stays until the visitor changes it.

## Stacks
- **Next.js:** a client component in the footer that calls the consent manager's reopen API; the footer in the root layout, so every route has it.
- **GTM:** the consent manager's template exposes its reopen function; the footer link calls it.
- **WordPress / Shopify:** the consent plugin's or app's "show settings" shortcode or block in the footer.

## Hand off only when
The consent manager is a paid account whose settings the repo can't change: say exactly which switch (the reopen widget) to turn on.

## Owning layer
- **site:** the footer link and the consent manager's setup in the root layout.
- **toolkit:** a shared consent component, fixed there once.
- **person:** the choice of a consent manager.
- Don't touch the banner's first layer (that is `lawful-eu/cookie-consent`'s) or the analytics setup.

## Forbidden shortcuts
- A "Cookie settings" link to the cookie policy that has no control on it.
- A control that only closes or hides something, without reopening the choice.
- The control only on the home page, while other layouts lack it.
- Showing the control to the checker's browser only.

## Don't
- Don't make the visitor e-mail or write in to withdraw consent.
