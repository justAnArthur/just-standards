## Done when
Every upload collection stores its files through a storage adapter, and an image uploaded in the preview's admin shows on
the preview's page.

## Make what is missing
- Use the storage the business context names. Without one, `@payloadcms/storage-s3` (or `-vercel-blob`) on the same version
  as `payload`: `s3Storage({ collections: { media: true }, bucket, config })`.
- A self-hosted store (such as Openinary through `@justanarthur/payload-storage-openinary`) counts the same, when the
  business context asks for it.
- Name the adapter's variables in `.env.example`.
- Images served from the storage host need it in `next.config` `images.remotePatterns`.

## Hand off only when
The bucket and its keys don't exist yet: the code and `.env.example` still land; say which variables the deployment needs.

## Don't
- Don't commit keys or a `media/` folder of uploads.
- Don't keep `staticDir` as a fallback in production.
