## Done when
Publishing a change in the admin shows it on the next request to every page that shows it, and a page nobody changed is
never rebuilt on a timer.

## Make what is missing
- Read the CMS in `'use cache'` functions with `cacheLife('weeks')` or `'max'`, tagged with `cacheTag` by what they read
  (`pages`, `pages:<id>`, a global's slug).
- Clear those tags where content changes: a collection's or global's `afterChange` and `afterDelete` hooks call
  `revalidateTag(tag, 'max')` (or `updateTag` inside a server action), skipped when `context.disableRevalidate` is set
  for seeds and migrations.
- On payload-www, read through its query helpers: they tag every read, and `@pro-laico/payload-revalidate` clears the
  tags on change.

## Hand off only when
The data comes from outside the CMS (a carrier's API, a feed) and has no change event to clear on: a timer there is the
data's own business, not this item's.

## Owning layer
- **Payload + Next site:** cached query functions with tags, and the hooks that clear them.
- **Toolkit (payload-www):** the shared query helpers and the revalidate plugin; fix a missing tag there.

## Forbidden shortcuts
- `export const revalidate = 1800`, `cacheLife('minutes'|'hours')` or `{ revalidate: N }` under a day on CMS reads in
  place of tags. A short `cacheLife` belongs only beside `cacheTag`s a change clears, in the same function, for what no
  save signals (a discount's validity window that opens and closes with the date).
- A bare `'use cache'` with no `cacheLife`: Next's default profile refreshes every 15 minutes.
- A `cacheTag` that no `revalidateTag`/`updateTag` clears: a collection slug of the same name, a `revalidatePath`, or a
  call in a comment doesn't clear it.
- Depending on payload-www without its revalidate plugin running (`withWWWConfig`), or with `revalidate: false`.
- `export const dynamic = 'force-dynamic'` to dodge staleness: every visitor then waits for the CMS.

## Don't
- Don't clear everything on every change (`revalidatePath('/', 'layout')`) when a tag would do: it rebuilds the site.

## Limits of the check
- It follows a tag from the hook entry that clears it (`hooks: {…}`, an `afterChange: […]` entry, or
  `hooks.<slot>.push(…)` / `hooks.<slot> = […]` in a plugin) but doesn't confirm that the config, collection or plugin
  holding that entry is itself used: a hook in code nothing runs still counts. Check that the collection is in the
  config and the plugin in `plugins`.
