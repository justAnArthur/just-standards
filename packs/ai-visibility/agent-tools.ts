// What a tool offered to an agent must say of itself, whichever way it is offered: shared by mcp and webmcp.
import { isRecord } from './read.ts'

const NAME = /^[A-Za-z0-9_.-]{1,128}$/
const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** What is wrong with a list of tools: a name an agent can't call, no description but the name again, no schema of an object. */
export function toolProblems(tools: unknown[]) {
  const problems: string[] = []
  const seen = new Set<string>()
  tools.forEach((tool, index) => {
    if (!isRecord(tool)) return void problems.push(`tool ${index + 1} is not an object`)
    const name = typeof tool.name === 'string' ? tool.name : ''
    const called = name ? `"${name.slice(0, 60)}"` : `tool ${index + 1}`
    if (!NAME.test(name))
      problems.push(`${called} has ${name ? 'a name of other characters than letters, digits, _, - and ., or over 128 of them' : 'no name'}`)
    else if (seen.has(name)) problems.push(`${called} is offered twice`)
    seen.add(name)
    const description = typeof tool.description === 'string' ? tool.description.trim() : ''
    if (!description) problems.push(`${called} has no description`)
    else if (plain(description) === plain(name)) problems.push(`${called} is described by its name alone`)
    if (!isRecord(tool.inputSchema)) problems.push(`${called} doesn't say what it takes (no inputSchema)`)
    else if (tool.inputSchema.type !== 'object') problems.push(`${called} takes a schema whose type is not "object"`)
  })
  return problems
}
