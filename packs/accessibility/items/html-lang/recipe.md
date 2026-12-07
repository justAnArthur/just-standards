## Done when
The check passes on the PR's preview, and every page's `<html lang>` is a BCP 47 tag (`sk`, `en`, `en-GB`, `fo`) naming the language the page is written in, so screen readers read it with the right voice and browsers and search engines know whom it is for.

## Make what is missing
Take the language from the page's own content and the site's locale config; on a multilingual site, from the locale of the route. When the check says a page's copy reads as another language, either the lang is wrong (a layout hard-codes one language) or the copy is (an untranslated page): fix the one that is wrong.

## Stacks
- **Next.js:** `<html lang={locale}>` in the root layout; under `app/[locale]`, the root layout lives in that segment (or reads the locale from `params`) so each language gets its own `lang`.
- **Payload + Next:** the locale codes come from the Payload localization config; map them to BCP 47 if they differ (`sk_SK` → `sk-SK`).
- **Astro:** `<html lang={Astro.currentLocale ?? 'sk'}>` in the layout.
- **Static:** the attribute in each page's `<html>`.

## Hand off only when
Never.

## Owning layer
- **site:** the root layout (or the locale segment's layout) that renders `<html>`; the locale comes from the route or the site's i18n config.
- **toolkit (payload-www):** when the layout comes from the shared toolkit, fix it there once so every site gets the locale-aware `lang`; don't patch one site's copy of it.
- **cms-content:** only when the copy itself is in the wrong language (an untranslated page): translate it in the CMS; don't change `lang` to match English copy on a Slovak route.
- Don't touch the middleware's locale detection or the hreflang config for this item.

## Forbidden shortcuts
- One `lang` hard-coded in a layout shared by several locales or sites.
- `lang` set to whatever the copy is (`en`) on a route that serves another locale, instead of translating the copy.
- `lang` set by client script after load: the served HTML is what is checked and what crawlers read.
- `og:locale`'s spelling (`sk_SK`) or a made-up tag (`xx`, `default`).
- A right `lang` on the home page only.

## Don't
- Don't hard-code one language in a layout shared by several sites or locales.
- Don't use `og:locale`'s underscore form (`sk_SK`) in `lang`.
