/**
 * When each change reached Next's prereleases, for `atLeast(version, since)`: a rule without one of these applies from
 * the release only, so a prerelease of it is never held to a change it may not have had. Each was read in
 * vercel/next.js at the tags named (present in v15.5.0, gone or changed at the tag).
 */

/**
 * In 16.0.0-beta.0, the first 16.0.0 prerelease; its canaries came after it. Checked at that tag: the `next lint`
 * command (src/cli/next-lint.ts), the `eslint`, `amp` and devIndicators options and runtime config
 * (src/server/config-shared.ts), next/amp and next/config, `unstable_rootParams` (server.js) are gone;
 * #84622 (next/legacy/image deprecated), #83351 (`preload`, `priority` deprecated) and #83822 (revalidateTag's
 * cacheLife profile) are in it.
 */
export const IN_16_BETA = ['16.0.0-beta.0', '16.0.0-canary.0']
/** `experimental.dynamicIO` left config-shared.ts in 16.0.0-canary.5 (still there in canary.4). */
export const DYNAMIC_IO_REMOVED = ['16.0.0-canary.5']
/** Stable `cacheLife`/`cacheTag` exports (cache.js) arrived in 16.0.0-canary.7 (absent in beta.0 and canary.6). */
export const CACHE_LIFE_STABLE = ['16.0.0-canary.7']
/** Async request APIs (vercel/next.js#68812): first in 15.0.0-canary.171 and 15.0.0-rc.1; 15.0.0-rc.0 predates them. */
export const ASYNC_REQUEST_APIS = ['15.0.0-canary.171', '15.0.0-rc.1']
