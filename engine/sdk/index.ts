// The public API for pack authors: import from 'just-standards/sdk' (and its subpaths), never from the engine's files.

/** The axe-core tags the engine runs (WCAG 2.2 A and AA): what an `axe` expectation's rules can come from. */
export { AXE_TAGS, closeBrowser } from '../core/checks/index.ts'
export type { Focus, Visit } from '../core/checks/index.ts'
export { ai, readable } from '../core/checks/index.ts'
export type { Context } from '../core/checks/index.ts'
export { run } from '../core/shell/index.ts'
export { http } from '../core/checks/index.ts'
export { lookup } from '../core/checks/index.ts'
export type { DnsType } from '../core/checks/index.ts'
/** Whether a URL is a deploy preview, whose own noindex (set by the host) says nothing about production. */
export { isPreview } from '../core/checks/index.ts'
export { resolve } from '../core/checks/index.ts'
export { runCheck } from '../core/checks/index.ts'
export { clickConsent, consentButtons, dismissConsent } from '../core/checks/index.ts'
export type { ConsentButton } from '../core/checks/index.ts'
export { crawl, hostOf, outOfIndex, pathOf, sampled, sitemapOf, sitemapLocs, sitemapPages, sitemapText, sitemapUrls, spread } from '../core/checks/index.ts'
export { BROWSER_UA, CRAWLER_UA, sameForUa } from '../core/checks/index.ts'
export type { Page } from '../core/checks/index.ts'
export { installDeps, managerOf } from '../core/checks/index.ts'
/**
 * Asked before a service that visits a page itself (Observatory) is given its address: not `clear` where the host that runs the checks
 * has sites it leaves alone, and the page may lead to one; `reason` says why that isn't known, for the outcome. Without such sites it is clear, and
 * asks nothing.
 */
export { type Clear, clearToVisit } from '../core/checks/index.ts'
/** Whether the checker was told to leave the host of `url` alone: evidence that counts what was left out must not lead there. */
export { leftAlone } from '../core/checks/index.ts'
export { get, local, sameUrl, timed, whyUnanswered } from '../core/checks/index.ts'
/** The name the checker's requests send, and a browser's or crawler's user agent with it after. */
export { checker, withChecker } from '../core/checks/index.ts'
/**
 * Runs reads the check can do without, such as one link of many: in a scan, one the site had refused throws
 * (`whyUnanswered` says `refused`) without making the whole check `refused`. Say in the evidence what wasn't read.
 */
export { aside } from '../core/checks/index.ts'
export { decode, select, streamed } from '../core/checks/index.ts'
export type { Element } from '../core/checks/index.ts'
export { expandHome } from '../core/workspace/index.ts'
export type { LoadedItem } from '../core/workspace/index.ts'
export { Item } from '../core/workspace/index.ts'
export type { Asset, Business, Check, CouldntMeasureReason, Finding, Outcome } from '../core/workspace/index.ts'
export { siteOf, trackingCookie } from '../core/checks/index.ts'
export { SDK_VERSION } from '../core/workspace/index.ts'
export { env, Env, hostEnv, toolEnv, which } from '../core/env/index.ts'
