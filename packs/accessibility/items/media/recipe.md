## Done when
The check passes on the PR's preview: axe-core finds no violation of `no-autoplay-audio`, `meta-refresh`, `blink` or `marquee` on the home page and four pages spread across the sitemap. Nothing plays sound on its own for more than three seconds, nothing blinks or scrolls as `<blink>`/`<marquee>`, and no page reloads or redirects on a timer.

## Make what is missing
- Captions, which a person checks (the item lists them under manual): a WebVTT file per language (`<track kind="captions" srclang="sk" src="…" default>`), made from the video's script or a transcription a person checks. Silent background video: no audio track and `muted`.
- Autoplaying sound: `muted` and controls to unmute, or no autoplay.
- `<meta http-equiv="refresh">` with a delay: a server redirect (301/308) instead, or no refresh.
- `<marquee>` and `<blink>`: plain text, or a CSS animation that respects `prefers-reduced-motion` and can be paused.

## Stacks
- **Next.js:** the video component takes a `captions` prop and renders `<track>`; redirects in `next.config` or middleware.
- **Payload + Next:** a captions upload field on the video collection.
- **Astro / static:** the video and layout components; redirects in the host's config.

## Hand off only when
Captions need a transcript only the business can approve (a spoken testimonial): draft it and ask a person to check it.

## Owning layer
- **cms-content:** the caption files and the video's audio.
- **ui:** the video component.
- **infra:** redirects at the host, when the site has no router of its own.

## Forbidden shortcuts
- A `<track kind="captions">` pointing at an empty or placeholder file.
- `kind="metadata"` or `kind="descriptions"` in place of captions.
- Moving the video into an iframe so axe doesn't see it.

## Don't
- Don't remove video controls; don't replace a meta refresh with a JavaScript timer.
