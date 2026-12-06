What fix runs have learned about Payload CMS repos. The nextjs pack's notes apply too; the repo's own AGENTS.md wins where it says otherwise.

- Content lives in the CMS: read it through the repo's own query helpers (often `queryDocs` or a `payload.find` wrapper), with `depth: 0` when relations aren't needed.
- A site-wide setting (an OG video, a default image) belongs on a global (SEO or site settings) as an upload field, read in `generateMetadata`, with a static file in `public/` as the fallback.
- Changing a collection or global schema needs a migration (`payload migrate:create`); say so in the PR when you add a field.
