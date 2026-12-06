## Accept only if
- [ ] A1 the fix lives in the layout that renders `<html>`: `app/**/layout.tsx`, `src/layouts/*`, or the toolkit's shared layout when the site imports it
- [ ] A2 reuses the site's locale source (the `[locale]` param, the i18n config, Payload's localization) if it exists
- [ ] A3 values come from the route's locale (i18n config, CMS localization), not literals
## Reject if
- [ ] R1 one `lang` hard-coded in a layout that several locales or sites share
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 `lang` changed to match untranslated copy instead of translating it
- [ ] R6 `lang` set by client script after load, or an underscore / made-up tag
