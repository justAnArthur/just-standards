// What a scripted model does on a page it is shown. Test-only.
import type { Errand, Task } from '../errand.ts'
import { scripted, type Scripted, type Step } from '../model.ts'

/** The ref of the element the step lists with `role` and `name`. */
export function refIn(step: Step, role: string, name: string) {
  const line = step.page.split('\n').find(line => line.includes(`] ${role} ${JSON.stringify(name)}`))
  if (!line) throw new Error(`no ${role} "${name}" in ${step.page}`)
  return line.slice(1, line.indexOf(']'))
}

export const click =
  (name: string, role = 'link'): Scripted =>
  step => ({ tool: 'click', ref: refIn(step, role, name) })

export const open = (link: string): Scripted => ({ tool: 'open', link })
export const stuck: Scripted = { tool: 'stuck', why: 'nothing more to try' }
export const done = (quote: string, answer = quote): Scripted => ({ tool: 'done', answer, quote })

export const errand = (task: Task, goal: string, lastSafeStep = 'Stop there.'): Errand => ({ task, goal, lastSafeStep, seen: '' })

export { scripted }
