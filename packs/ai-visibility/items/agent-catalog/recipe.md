## Done when
The check passes on the PR's preview: each catalog the site serves is JSON in the form its specification asks for, and every address it lists answers. ARD (`/.well-known/ard.json`): `entries`, each with an `identifier` (an absolute URI), a `type` (a media type) and one of `url` and `data`. RFC 9727 (`/.well-known/api-catalog`): a `linkset`, served as `application/linkset+json`.

## Make what is missing
- Build the catalog from the site's own routes and addresses, so one that moves takes its entry along.
- List only what works today and is meant for outsiders.
- If nothing is left to list, delete the catalog.

## Stacks
- **Next.js:** route handlers under `app/.well-known/`.
- **Astro / static:** a file in `public/.well-known/`, with its content type set in the host's configuration.

## Hand off only when
The host can't set the content type of a static file.

## Owning layer
- **Site:** the routes or files.
- **Infra:** a host's header configuration.

## Forbidden shortcuts
- An entry for something the site doesn't have.
- Addresses that answer only the checker.
