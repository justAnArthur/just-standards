## Done when
The check passes on the PR's preview: the JSON-LD of who runs the site has `sameAs` with the full addresses of its own profiles, the ones its footer or header links.

## Make what is missing
- Take the addresses from the links the site already has, and open each: it must be this organisation's profile.
- Add entries that name it for certain where they exist: its Wikidata item, its entry in a public register.
- Write the list once, and let the footer and the JSON-LD read it.

## Stacks
- **Next.js:** the component that renders the Organization's JSON-LD.
- **Payload + Next:** the global that holds the social links.

## Hand off only when
It isn't clear whether a profile belongs to the organisation.

## Owning layer
- **Site:** the JSON-LD.
- **CMS content:** the list of profiles.

## Forbidden shortcuts
- A network's front page, or a search on it.
- A profile of someone else with the same name.
- A profile made for the check.
- Removing the links from the footer.
