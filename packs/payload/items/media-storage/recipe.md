## Done when
Every upload collection stores its files through a storage adapter that is on, names that collection, and reads its
bucket and credentials from the environment; and an image uploaded in the preview's admin shows on the preview's page.

## Make what is missing
- Use the storage the business context names. Without one, `@payloadcms/storage-s3` (or `-vercel-blob`) on the same version
  as `payload`: `s3Storage({ collections: { media: true }, bucket, config })`.
- A self-hosted store (such as Openinary through `@justanarthur/payload-storage-openinary`) counts the same, when the
  business context asks for it.
- Name the adapter's variables in `.env.example`.
- Images served from the storage host need it in `next.config` `images.remotePatterns`.

## Hand off only when
The bucket and its keys don't exist yet: the code and `.env.example` still land; say which variables the deployment needs.

## Owning layer
- **Payload + Next site:** the storage plugin in the site's `payload.config` (or `plugins.ts`), and its variables in `.env.example`.
- **Toolkit (payload-www):** when the shared config wraps the storage adapter, configure it through the toolkit's option and fix the toolkit, not a second adapter in the site.
- **Infra:** the bucket, its keys and the CDN in front of it; their values live in the host's environment, never in the repo.

## Forbidden shortcuts
- An adapter listed with an empty `bucket`, an empty or missing token, or `config: {}`.
- Credentials written in the code instead of read from the environment.
- The adapter with `enabled: false`, or storing a collection other than the upload collections.
- `disableLocalStorage: false`, or a `staticDir` kept as a production fallback.
- Installing the package with no `*Storage({…})` call in the plugins.

## Don't
- Don't commit keys or a `media/` folder of uploads.
- Don't keep `staticDir` as a fallback in production.
