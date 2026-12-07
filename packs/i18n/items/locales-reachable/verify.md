## Accept only if
- [ ] A1 the fix lives in the locale routing and config (`app/[locale]/**`, middleware, the i18n config) or the CMS's localized home content
- [ ] A2 reuses the site's locale list (i18n config, Payload localization) if it exists
- [ ] A3 each language's home copy comes from the CMS or the locale's dictionary, not the default language's text
## Reject if
- [ ] R1 the default language's home served again under another `lang`
- [ ] R2 the check is satisfied only for the checked pages / UA
- [ ] R3 a new helper duplicates an existing one
- [ ] R4 changes outside the item's scope (unrelated refactors, formatting churn)
- [ ] R5 a language removed from the switcher or hreflang instead of fixing its home
- [ ] R6 a locale home that redirects into another language, or a "coming soon" placeholder
