## Done when
Editing a page or post in the admin shows the page next to the form, updating as they type.

## Make what is missing
`admin.livePreview: { url: ({ data, locale }) => ..., collections: ['pages', 'posts'], breakpoints }` in the config, and
`@payloadcms/live-preview-react`'s `RefreshRouteOnSave` in the frontend layout when draft mode is on, with drafts that
autosave on the previewed collections (`versions: { drafts: { autosave: { interval: 375 } } }`), so the page refreshes as
the editor types; or `useLivePreview` in a client component, which renders the form's state without a save.

## Hand off only when
Never.

## Owning layer
- **Payload + Next site:** `admin.livePreview` (or a collection's `admin.livePreview`) in the config, and the listener in the frontend layout.
- **Toolkit (payload-www):** a shared live-preview config or listener the toolkit ships is used, not copied.

## Forbidden shortcuts
- `livePreview: {}` with no `url`, or a `livePreview` only inside a comment.
- Setting `livePreview` in the admin with no `RefreshRouteOnSave` or `useLivePreview` on the frontend, so the preview never updates.
- `RefreshRouteOnSave` with drafts that don't autosave: the preview changes only when the editor presses Save.

## Don't
- Don't show drafts to visitors: preview only under draft mode.
