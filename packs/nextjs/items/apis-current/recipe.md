## Done when
The check passes on the PR's branch and the app builds, lints and tests as the repo's AGENTS.md says: nothing the installed Next major removed or deprecated is left in `next.config`, the source or the package.json scripts; every `page`, `layout`, `route`, `default` and metadata image file awaits `params` and `searchParams` (or unwraps them with React's `use` in a Client Component); every `cookies()`, `headers()` and `draftMode()` is awaited, also behind helpers; and the pages render what they did before.

## Make what is missing
Each hit says whether it is removed, deprecated or a sync request read, and names the replacement.

**Removed** (fails the build or the page), as the upgrade guide for that version says:
- **`next lint` in a script (16):** `npx @next/codemod@canary next-lint-to-eslint-cli .`, or call `eslint .` (or `biome check`) directly. `next build` no longer lints, so CI runs the lint script itself.
- **`eslint` in next.config (16):** delete the option.
- **`serverRuntimeConfig` / `publicRuntimeConfig` / `next/config` (16):** read `process.env.X` on the server and `process.env.NEXT_PUBLIC_X` in the client; `await connection()` before reading a value that must come at runtime.
- **`experimental.ppr`, `dynamicIO`, `useCache`, `experimental_ppr` (16):** delete them. Turn on `cacheComponents` only if the app adopted Cache Components (it changes what the build rejects).
- **`revalidateTag('tag')` (16):** `revalidateTag('tag', 'max')`, or `updateTag('tag')` in a Server Action that must show the change at once.
- **A parallel route slot without `default.js` (16):** add `default.tsx` returning `null` (or calling `notFound()`).
- **A webpack config under Turbopack (16):** move it to the top-level `turbopack` option; if a plugin can't move, build with `next build --webpack` and say why in the PR.
- **`unstable_rootParams` (16):** `next/root-params`. **AMP (16):** remove it. **`viewTransition` (16.3), `appNewScrollHandler` (16.4), the removed `devIndicators` options:** delete them.
- **`@next/font` (15):** `next/font/google` or `next/font/local`, and drop the package. **`runtime = 'experimental-edge'` (15):** `'edge'` or delete it.

**Request APIs** (15 made them async, 16 removed sync access):
- Run the codemod first, from the app's folder: `npx @next/codemod@canary next-async-request-api .`, then fix its `@next-codemod-error` comments and `UnsafeUnwrapped*` casts.
- **Server Components, `generateMetadata`, route handlers:** `async`, the prop typed as a Promise (`PageProps<'/blog/[slug]'>`, `LayoutProps`, `RouteContext` from `next typegen`), `const { slug } = await params`.
- **Client Components:** `const { slug } = use(params)`.
- **`cookies()` / `headers()` / `draftMode()`:** `const store = await cookies()`. A helper that returns one is `async` and awaits it, and its callers await the helper.
- **Metadata images in 16:** their `params` and `id` are Promises too; `generateImageMetadata` and a nested `generateStaticParams` still get plain params.

**Deprecated** (works until the next major):
- **`<Image priority>` (16):** `preload` (or `loading="eager"`), on the one LCP image per page. **`next/legacy/image`:** `next/image`.
- **`unstable_cacheLife` / `unstable_cacheTag` (16):** `cacheLife` / `cacheTag` from `next/cache`. **`experimental.turbopack`:** the top-level `turbopack`.
- **`runtime = 'edge'`, `preferredRegion` (16):** delete them; edge-only request handling moves to `proxy.ts`.
- **`useFormState`:** `useActionState` from `react`. **`serverComponentsExternalPackages`, `bundlePagesExternals`:** `serverExternalPackages`, `bundlePagesRouterDependencies`. **`onLoadingComplete`:** `onLoad`.

## Stacks
- **next-intl:** `const { locale } = await params` in layouts and `generateMetadata`, then `setRequestLocale(locale)`.
- **Payload + Next:** the generated `(payload)` admin files follow the Payload release: upgrade `payload` and `@payloadcms/*` with Next, don't edit them by hand. Only the site's own `(frontend)` files change.

## Hand off only when
A plugin the build needs only works through a webpack config and has no Turbopack equivalent: build with `--webpack` and name the plugin in the PR.

## Owning layer
- **Next.js site:** the app's own `next.config`, `app/`, `src/` and package.json scripts.
- **Payload + Next (payload-www):** a removed option set by the shared toolkit's config wrapper is fixed in the toolkit and released, then bumped here; don't patch it in the site's `node_modules` or override it locally.
- Don't touch the generated `(payload)` admin routes, `importMap.js` or `payload-types.ts`.

## Forbidden shortcuts
- Pinning `next` back to an older major so the rules stop applying.
- An `UnsafeUnwrapped*` cast, `as any` or `// @ts-expect-error` over a sync `params` or `cookies()` read.
- Moving a deprecated or removed import into a wrapper file that re-exports it (`export { useFormState } from 'react-dom'`).
- A helper that returns `cookies()` unawaited, so the call sites read `.get()` off a Promise.
- Quoting an option's key (`'eslint': {}`) or building the config object dynamically so the option is still set.
- Silencing the deprecation warning, or keeping a removed option "for later".

## Don't
- Don't await inside a `'use cache'` function: read the values outside and pass them in.
- Don't change behaviour while renaming: a preloaded image stays preloaded.
