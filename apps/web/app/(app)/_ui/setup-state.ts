// Where a business is in its setup: which steps are done, which one is next. Pure, so the server and tests share it.

/** The cookie that remembers how a business left its websites-and-context step: continued, or put off. */
export const detailsCookie = (slug: string) => `setup-details-${slug}`

export type DetailsChoice = 'done' | 'skipped'

/** A step's state, as the step cards draw it: `later` is a step that a coming phase brings. */
export type StepState = 'done' | 'current' | 'todo' | 'skipped' | 'later'

export type SetupStep = 'repos' | 'standards' | 'details' | 'machine' | 'run'

export interface SetupFacts {
  /** Repo assets picked. */
  repos: number
  /** Packs picked on purpose, rather than the defaults followed. */
  packsPicked: boolean
  /** How the websites-and-context step was left, if it was. */
  details?: DetailsChoice
  /** A check run was ever started. */
  ran: boolean
}

/** Each step's state: done ones, the first one still to do as current, the rest to do. Connecting a machine is later. */
export function setupStates(facts: SetupFacts): Record<SetupStep, StepState> {
  const done: Record<Exclude<SetupStep, 'machine'>, boolean> = {
    repos: facts.repos > 0,
    standards: facts.packsPicked,
    details: facts.details === 'done',
    run: facts.ran,
  }
  const skipped = { details: facts.details === 'skipped' }
  const order = ['repos', 'standards', 'details', 'run'] as const
  const current = order.find(step => !done[step] && !(step === 'details' && skipped.details))
  const stateOf = (step: (typeof order)[number]): StepState => {
    if (done[step]) return 'done'
    if (step === current) return 'current'
    if (step === 'details' && skipped.details) return 'skipped'
    return 'todo'
  }
  return {
    repos: stateOf('repos'),
    standards: stateOf('standards'),
    details: stateOf('details'),
    machine: 'later',
    run: stateOf('run'),
  }
}

/** How many of the steps that can be done now are done (connecting a machine isn't one yet). */
export function setupProgress(states: Record<SetupStep, StepState>): { done: number; of: number } {
  const steps = (Object.keys(states) as SetupStep[]).filter(step => states[step] !== 'later')
  return { done: steps.filter(step => states[step] === 'done' || states[step] === 'skipped').length, of: steps.length }
}
