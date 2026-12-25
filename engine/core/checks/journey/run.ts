// What one run of a journey leaves for the program to judge: its record, and what the browser confirmed as it ended.
import type { RunRecord } from './evidence.ts'

/** A control the run acted on or was stopped at. */
export interface Control {
  name: string
  /** a form field */
  field: boolean
}

/** A form field of a page that is enabled and uncovered. */
export interface UsableField {
  /** an input's type, `textarea` or `select` */
  type: string
  name: string
}

/** The page the run ended on. */
export interface LastPage {
  url: string
  title: string
  /** the first one */
  heading: string
  text: string
  fields: UsableField[]
}

/** A main document that answered an error, asked for once more at the end. */
export interface ErrorPage {
  /** the record's step that got it */
  step: number
  again: number
  /** a firewall's challenge or a login wall, at either ask */
  wall: boolean
}

/** A cover on a control, after the program pressed Escape and every button in the cover the fence doesn't bar. */
export interface Cover {
  step: number
  control: Control
  stillCovered: boolean
  /** whether it stays can't be proven: nothing measured, or a way through that can't be told */
  unsure?: boolean
  /** the cover's buttons the fence bars; `asksData`: it belongs with an e-mail, phone, text or password field of the same cover */
  barred: { name: string; asksData: boolean }[]
}

/** What happened during a press of a control. */
export interface PressEffects {
  address: boolean
  text: boolean
  tree: boolean
  request: boolean
  dialog: boolean
  popup: boolean
  download: boolean
  /** a mailto: or tel: */
  away: boolean
  /** our gate, guard or fence refused something */
  refused: boolean
  /** the page was still loading */
  loading: boolean
}

export interface Press {
  step: number
  control: Control
  first: PressEffects
  /** the program's own press at the end */
  again: PressEffects
}

export interface Run {
  record: RunRecord
  last: LastPage
  errorPage?: ErrorPage
  cover?: Cover
  press?: Press
  /** the page reloaded, redirected or changed with nobody touching it */
  moved: boolean
  /** robots.txt barred a page the run needed */
  robots: boolean
  /** our gate refused something the page's content may hang on */
  gated: boolean
  /** why the run ended where the model didn't end it */
  ended?: 'time' | 'budget' | 'prerequisite' | 'refused' | 'unavailable' | 'error' | 'moves'
}
