export { canLaunch, closeBrowser, visit } from './browser.ts'
export type { Focus, Visit } from './browser.ts'
export { clickConsent, consentButtons, dismissConsent } from './consent.ts'
export type { ConsentButton } from './consent.ts'
export { crawl, hostOf, pathOf, resolve, sitemapOf, sitemapPages, spread } from './crawl.ts'
export type { Page } from './crawl.ts'
export { decode, select } from './html.ts'
export type { Element } from './html.ts'
export { siteOf, trackingCookie } from './trackers.ts'
export type {
  ComputedStyleOf,
  DomAnimation,
  DomDocument,
  DomElement,
  DomField,
  DomImage,
  DomList,
  DomNode,
  DomRect,
  DomRoot,
  DomStyle,
  DomStyleSheet,
  DomVideo,
  StyleSheetConstructor,
} from './dom.ts'
