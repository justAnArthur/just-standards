// What a visitor is asked about tracking, and what tracks them: cookie banners' buttons, and trackers' requests and cookies.
export { clickConsent, consentButtons, dismissConsent } from './consent.ts'
export type { ConsentButton } from './consent.ts'
export { siteOf, TRACKERS, trackerOf, trackingCookie } from './trackers.ts'
